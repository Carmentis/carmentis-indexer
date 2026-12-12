import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { RequestedAccountUpdate, Utils } from "@cmts-dev/carmentis-sdk-core";
import { CometbftApiService } from "./cometbft-api.service";
import { StateCommitService } from "./state-commit.service";
import { NodeStatusService } from "./node-status.service";
import { QueryService } from "./query.service";
import { MicroblockStorageService } from "./microblock-storage.service";
import { AccountBackupService } from "./account-backup.service";
import { ChainEntity } from "../entities/chain.entity";
import { BlockEntity } from "../entities/block.entity";
import { MicroblockFileEntity } from "../entities/microblock-file.entity";
import { ValidatorNodeEntity } from "../entities/validator-node.entity";
import { VotingPowerEntity } from "../entities/voting-power.entity";
import { SyncStateService } from "./sync-state.service";
import { AccountEntity } from "../entities/account.entity";
import { DataSource, EntityManager } from "typeorm";
import { CometClient } from "../comet-rpc/CometClient";

const HEALTHY_SYNC_DELAY = 1 * 1000;
const DEGRADED_SYNC_DELAY = 10 * 1000;

@Injectable()
export class SyncService implements OnModuleInit {
    private readonly logger = new Logger();
    private syncDelay = HEALTHY_SYNC_DELAY;

    constructor(
        private readonly cometbft: CometbftApiService,
        private readonly stateCommitService: StateCommitService,
        private readonly microblockStorageService: MicroblockStorageService,
        private readonly accountBackupService: AccountBackupService,
        private readonly syncState: SyncStateService,
        private readonly queryService: QueryService,
        private readonly nodeStatusService: NodeStatusService,
        private readonly dataSource: DataSource,
    ) {}

    async onModuleInit() {
        await this.nodeStatusService.updateAll();
        this.scheduleNextSynchronization();
    }

    scheduleNextSynchronization() {
        setTimeout(
            () =>
                this.synchronize()
                    .then(() => {
                        if (this.syncDelay !== HEALTHY_SYNC_DELAY) {
                            this.logger.log(`Switching to healthy sync delay (${HEALTHY_SYNC_DELAY}ms)`);
                            this.syncDelay = HEALTHY_SYNC_DELAY;
                        }
                    })
                    .catch((err) => {
                        this.logger.error(`Synchronization error: ${err}`);
                        if (this.syncDelay !== DEGRADED_SYNC_DELAY) {
                            this.logger.warn(`Switching to degraded sync delay (${DEGRADED_SYNC_DELAY}ms)`);
                            this.syncDelay = DEGRADED_SYNC_DELAY;
                        }
                        this.cometbft.changeNode();
                    }),
            this.syncDelay,
        );
    }

    async synchronize() {
        try {
            this.logger.log(`Starting sync process`);

            const { knownHeight, latestBlockHeight } = await this.getSyncStatus();
            this.logger.log(
                `Known height = ${knownHeight}, latest block height = ${latestBlockHeight}`,
            );

            let synchronized = true;

            for (
                let height = knownHeight + 1;
                height <= latestBlockHeight;
                height++
            ) {
                const success = await this.dataSource.transaction(async (manager) => {
                    return await this.syncBlock(manager, height);
                });
                if (!success) {
                    // we break on error to avoid ending up with an unknown block that
                    // will never be reconciled
                    synchronized = false;
                    break;
                }
                this.syncState.setHeights(height, latestBlockHeight);
            }
            if (synchronized) {
                await this.accountBackupService.writeBackup(latestBlockHeight);
            }
        }
        finally {
            this.scheduleNextSynchronization();
        }
    }

    async syncBlock(manager: EntityManager, height: number): Promise<boolean> {
        this.logger.log(`Fetching block ${height}`);
        const blockData = await this.cometbft.getBlockAtHeight(height);
        if (blockData === null) {
            return false;
        }
        await this.stateCommitService.commitBlock(
            manager,
            height,
            blockData,
        );
        const blockModifiedAccounts = await this.cometbft.getBlockModifiedAccountsAtHeight(height);
        const modifiedAccounts = blockModifiedAccounts.modifiedAccounts;
        await this.syncModifiedAccounts(manager, modifiedAccounts);
        const { microblocks, feesInAtomics } = await this.syncMicroblocks(manager, height);
        await this.stateCommitService.commitBlockMicroblocksAndFees(
            manager,
            height,
            microblocks,
            feesInAtomics,
        );
        const { milliseconds } = CometClient.parseTimestamp(blockData.commit?.header.time);
        await this.syncVotingPowers(
            manager,
            height,
            milliseconds,
        );
        return true;
    }

    async syncModifiedAccounts(
        manager: EntityManager,
        modifiedAccounts: Uint8Array[],
    ) {
        const requestedAccountUpdates: RequestedAccountUpdate[] = [];
        for (const modifiedAccount of modifiedAccounts) {
            let lastKnownHistoryHash = new Uint8Array(32);
            const account = await manager.findOne(AccountEntity, {
                where: { id: Utils.binaryToHexa(modifiedAccount) },
            });
            if (account !== null && account.lastHistoryHash !== "") {
                lastKnownHistoryHash = Utils.binaryFromHexa(
                    account.lastHistoryHash,
                );
            }
            requestedAccountUpdates.push({
                accountHash: modifiedAccount,
                lastKnownHistoryHash,
            });
        }

        const balances = new Map<string, number>();

        for (let round = 1; requestedAccountUpdates.length > 0; round++) {
            this.logger.log(
                `Fetching ${requestedAccountUpdates.length} account updates (round #${round})`,
            );
            const accountUpdates = await this.cometbft.getAccountUpdates(
                requestedAccountUpdates,
            );
            for (const update of accountUpdates.list) {
                const index = requestedAccountUpdates.findIndex((requestedUpdate) =>
                    Utils.binaryIsEqual(requestedUpdate.accountHash, update.accountHash)
                );
                if (index === -1) {
                    throw new Error(`inconsistency in getAccountUpdates() response`);
                }

                let balance: number;
                const accountId = Utils.binaryToHexa(update.accountHash);
                const storedBalance = balances.get(accountId);
                if (storedBalance === undefined) {
                    await this.stateCommitService.commitAccountAndLocks(
                        manager,
                        accountId,
                        update.currentState,
                    );
                    balance = update.currentState.balance;
                } else {
                    balance = storedBalance;
                }
                const newBalance = await this.stateCommitService.commitAccountHistory(
                    manager,
                    accountId,
                    balance,
                    update.historyUpdate,
                );
                balances.set(accountId, newBalance);

                if (update.historyUpdate.length === 0) {
                    // The node does not send an empty historyUpdate when its internal limit of entries in
                    // a single response is reached. Only if it's really empty. So we can safely remove
                    // this request from the pool.
                    requestedAccountUpdates.splice(index, 1);
                    continue;
                }

                const lastUpdateEntry = update.historyUpdate[update.historyUpdate.length - 1];
                if (Utils.binaryIsEqual(
                    requestedAccountUpdates[index].lastKnownHistoryHash,
                    lastUpdateEntry.previousHistoryHash
                )) {
                    // we've reached 'lastKnownHistoryHash'
                    // remove this request from the pool
                    requestedAccountUpdates.splice(index, 1);
                }
                else {
                    // we haven't reached 'lastKnownHistoryHash' yet
                    // set or update 'firstHistoryHash' and keep the request in the pool for the next round
                    requestedAccountUpdates[index].firstHistoryHash = lastUpdateEntry.previousHistoryHash;
                }
            }
        }
    }

    async beginMicroblockUpdate(manager: EntityManager, height: number) {
        const record = await manager.createQueryBuilder(MicroblockFileEntity, "f")
            .orderBy('f.id', 'DESC')
            .getOne();

        let fileId: number = record?.id ?? 0;
        let offset: number = record?.size ?? 0;

        if (fileId === 0 || offset >= MicroblockStorageService.getMaxMicroblockFileSize()) {
            fileId++;
            offset = 0;
            await manager.save(MicroblockFileEntity, {
                id: fileId,
                minHeight: height,
                maxHeight: height,
                size: 0,
            });
        }
        await this.microblockStorageService.beginUpdate(fileId, offset);
    }

    async closeMicroblockUpdate(manager: EntityManager, height: number) {
        const fileId = this.microblockStorageService.getFileId();
        const pointer = this.microblockStorageService.getPointer();
        await this.microblockStorageService.closeUpdate();
        await manager.save(MicroblockFileEntity, {
            id: fileId,
            maxHeight: height,
            size: pointer,
        });
    }

    async syncMicroblocks(manager: EntityManager, height: number) {
        await this.beginMicroblockUpdate(manager, height);
        let microblocks = 0;
        let feesInAtomics = 0;

        for (let partIndex = 0; ; partIndex++) {
            const blockContent = await this.cometbft.getRawBlockContentAtHeight(
                height,
                partIndex,
            );
            const serializedMicroblocks = blockContent.serializedMicroblocks;
            const count = serializedMicroblocks.length;
            const pNdx = partIndex + 1;
            const nParts = blockContent.numberOfParts;
            this.logger.log(
                `Fetched ${count} microblock(s) for block ${height} (part ${pNdx} of ${nParts})`,
            );
            for (const serializedMicroblock of serializedMicroblocks) {
                feesInAtomics += await this.stateCommitService.commitMicroblock(
                    manager,
                    height,
                    serializedMicroblock,
                );
                microblocks++;
            }
            if (partIndex >= blockContent.numberOfParts - 1) {
                break;
            }
        }
        await this.closeMicroblockUpdate(manager, height);
        return { microblocks, feesInAtomics };
    }

    async syncVotingPowers(
        manager: EntityManager,
        height: number,
        blockTimestamp: number,
    ) {
        // get the known voting powers from the DB
        const votingPowers = await this.queryService.getCurrentVotingPowers();

        // get the validators at the requested height from Comet
        const validators = await this.cometbft.getValidators(height);
        const definedValidators = new Set();

        // update the DB according to the list of validators returned by Comet
        for (const validator of validators) {
            const address = validator.address;
            const votingPower = Number(validator.voting_power);
            const node = await manager.findOne(ValidatorNodeEntity, {
                where: { address },
            });
            if (node === null) {
                this.logger.warn(`node with address '${address}' not found`);
                continue;
            }
            const nodeId = node.virtualBlockchainId;
            definedValidators.add(nodeId);
            const previousVotingPower = votingPowers.find(
                (vp) => vp.nodeId === nodeId,
            );
            if (
                previousVotingPower === undefined ||
                previousVotingPower.votingPower !== votingPower
            ) {
                this.logger.log(
                    `setting voting power of node ${nodeId} to ${votingPower}`,
                );
                await manager.save(ValidatorNodeEntity, {
                    virtualBlockchainId: nodeId,
                    currentVotingPower: votingPower,
                });
                await manager.save(VotingPowerEntity, {
                    nodeId,
                    height,
                    timestamp: blockTimestamp,
                    votingPower,
                });
            }
        }

        // update former known validators which are not in the list returned by Comet anymore
        // but still have a voting power greater than 0 in the DB
        for (const vp of votingPowers) {
            if (!definedValidators.has(vp.nodeId) && vp.votingPower !== 0) {
                this.logger.log(
                    `setting voting power of node ${vp.nodeId} to 0`,
                );
                await manager.save(ValidatorNodeEntity, {
                    virtualBlockchainId: vp.nodeId,
                    currentVotingPower: 0,
                });
                await manager.save(VotingPowerEntity, {
                    nodeId: vp.nodeId,
                    height,
                    timestamp: blockTimestamp,
                    votingPower: 0,
                });
            }
        }
    }

    async getSyncStatus() {
        // get the current known status of the chain
        const knownStatus = await ChainEntity.findOneBy({ id: 1 });

        // get the known height
        const lastKnownBlock = await BlockEntity.find({
            order: {
                height: "DESC",
            },
            take: 1,
        });
        const knownHeight =
            lastKnownBlock.length == 0 ? 0 : lastKnownBlock[0].height;

        // get the actual chain status from the node
        const actualStatus = await this.cometbft.getChainStatus();
        if (actualStatus === null) {
            throw new Error(`Cannot get the chain status`);
        }
        const earliestBlockHash = actualStatus?.sync_info?.earliest_block_hash;
        if (earliestBlockHash === undefined) {
            throw new Error(`Cannot get the earliest block hash`);
        }
        const latestBlockHeight = Number(actualStatus?.sync_info?.latest_block_height ?? 0);

        if (knownStatus === null) {
            await ChainEntity.save({
                id: 1,
                earliestBlockHash,
                network: actualStatus?.node_info?.network ?? "",
                version: actualStatus?.node_info?.version ?? "",
            });
        } else {
            if (earliestBlockHash !== knownStatus.earliestBlockHash) {
                throw new Error(
                    `Earliest block hash mismatch detected. Was the chain reset?\n` +
                    `If so, please delete the database and restart the indexer.`,
                );
            }
        }
        return { knownHeight, latestBlockHeight };
    }
}
