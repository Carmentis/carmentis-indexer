import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import {
    CometClient,
    type CommitResponse,
    type StatusResponse,
    type GenesisResponse,
    type ValidatorsResponse,
    type ValidatorInfo,
} from "../comet-rpc/CometClient";
import { CometRpcError } from "../comet-rpc/CometRpcError";
import * as v from "valibot";
import {
    AbciRequest,
    AbciRequestType,
    AbciResponseType,
    AbciResponse,
    BlockInformationAbciResponseSchema,
    BlockInformationAbciResponse,
    RawBlockContentAbciResponseSchema,
    RawBlockContentAbciResponse,
    BlockModifiedAccountsAbciResponseSchema,
    BlockModifiedAccountsAbciResponse,
    RequestedAccountUpdate,
    AccountUpdatesAbciResponseSchema,
    AccountUpdatesAbciResponse,
    AccountProofAbciResponse,
    MicroblockProofAbciResponse,
    Utils,
    AccountProofAbciResponseSchema,
    MicroblockProofAbciResponseSchema,
} from "@cmts-dev/carmentis-sdk-core";

export interface BlockData {
    commit: CommitResponse | null;
    appVbRadixHash: Uint8Array;
    appTokenRadixHash: Uint8Array;
    appStorageHash: Uint8Array;
    size: number;
    microblockCount: number;
}

const NODE_POOL_SIZE = 4;

@Injectable()
export class CometbftApiService implements OnModuleInit {
    private readonly client: CometClient;
    private readonly nodeUrls: string[] = [];
    private nodeIndex: number;
    private readonly logger = new Logger();

    constructor() {
        for (let n = 0; n < NODE_POOL_SIZE; n++) {
            this.nodeUrls[n] = process.env[`NODE${n + 1}_URL`] ?? "";
        }
        this.nodeIndex = this.nodeUrls.findIndex((url) => url !== "");
        if (this.nodeIndex === -1) {
            throw new Error(`At least one NODEx_URL should be specified`);
        }
        this.client = new CometClient;
    }

    getCurrentNodeUrl() {
        return this.nodeUrls[this.nodeIndex];
    }

    changeNode() {
        const currentNodeIndex = this.nodeIndex;
        do {
            this.nodeIndex = (this.nodeIndex + 1) % NODE_POOL_SIZE;
        } while(this.getCurrentNodeUrl() === "");
        if (this.nodeIndex !== currentNodeIndex) {
            this.logger.log(`switching to node '${this.getCurrentNodeUrl()}'`);
        }
    }

    async onModuleInit() {}

    private async getClient(url: string = this.getCurrentNodeUrl()) {
        this.client.setNodeUrl(url);
        return this.client;
    }

    async getBlockAtHeight(height: number): Promise<BlockData | null> {
        // we use the 'commit' method instead of 'block' which would also send all
        // the block transactions and may exceed the maximum size of a Go GRPC query
        const client = await this.getClient();
        let commitData: CommitResponse | null;
        try {
            commitData = await client.commit(height);
        } catch (error) {
            if (error instanceof CometRpcError && error.isInvalidHeightError()) {
                this.logger.warn(
                    `commit data not available for block at height ${height}`,
                );
                commitData = null;
            } else {
                throw error;
            }
        }
        const request: AbciRequest = {
            requestType: AbciRequestType.GET_BLOCK_INFORMATION,
            height,
        };
        const abciResponse = await client.abciQuery(request);
        if (abciResponse.responseType !== AbciResponseType.BLOCK_INFORMATION) {
            this.logger.warn(`failed to fetch block information`);
            return null;
        }
        v.parse(BlockInformationAbciResponseSchema, abciResponse);
        const parsedResponse = abciResponse as BlockInformationAbciResponse;
        const blockData = {
            commit: commitData,
            appVbRadixHash: parsedResponse.applicationStateHashes.vbRadixHash,
            appTokenRadixHash: parsedResponse.applicationStateHashes.tokenRadixHash,
            appStorageHash: parsedResponse.applicationStateHashes.storageHash,
            size: parsedResponse.size,
            microblockCount: parsedResponse.microblockCount,
        };
        return blockData;
    }

    async getRawBlockContentAtHeight(
        height: number,
        partIndex: number,
    ): Promise<RawBlockContentAbciResponse> {
        const request: AbciRequest = {
            requestType: AbciRequestType.GET_RAW_BLOCK_CONTENT,
            height,
            partIndex,
        };
        const abciResponse = await this.client.abciQuery(request);
        if (this.unexpectedAbciResponse(abciResponse, AbciResponseType.RAW_BLOCK_CONTENT)) {
            throw new Error(`failed to fetch content of block ${height}`);
        }
        v.parse(RawBlockContentAbciResponseSchema, abciResponse);
        return abciResponse as RawBlockContentAbciResponse;
    }

    async getBlockModifiedAccountsAtHeight(
        height: number,
    ): Promise<BlockModifiedAccountsAbciResponse> {
        const request: AbciRequest = {
            requestType: AbciRequestType.GET_BLOCK_MODIFIED_ACCOUNTS,
            height,
        };
        const abciResponse = await this.client.abciQuery(request);
        if (this.unexpectedAbciResponse(abciResponse, AbciResponseType.BLOCK_MODIFIED_ACCOUNTS)) {
            throw new Error(`failed to fetch modified accounts at height ${height}`);
        }
        v.parse(BlockModifiedAccountsAbciResponseSchema, abciResponse);
        return abciResponse as BlockModifiedAccountsAbciResponse;
    }

    async getAccountUpdates(
        requestedAccountUpdates: RequestedAccountUpdate[],
    ): Promise<AccountUpdatesAbciResponse> {
        const request: AbciRequest = {
            requestType: AbciRequestType.GET_ACCOUNT_UPDATES,
            list: requestedAccountUpdates,
        };
        const abciResponse = await this.client.abciQuery(request);
        if (this.unexpectedAbciResponse(abciResponse, AbciResponseType.ACCOUNT_UPDATES)) {
            throw new Error(`failed to fetch account updates (${requestedAccountUpdates.length} account(s) requested)`);
        }
        v.parse(AccountUpdatesAbciResponseSchema, abciResponse);
        return abciResponse as AccountUpdatesAbciResponse;
    }

    async getChainStatus(): Promise<StatusResponse | null> {
        const client = await this.getClient();
        try {
            return await client.status();
        } catch (error) {
            console.log(error);
            return null;
        }
    }

    async getGenesis(): Promise<GenesisResponse | null> {
        const client = await this.getClient();
        try {
            return await client.genesis();
        } catch (error) {
            console.log(error);
            return null;
        }
    }

    async getValidators(height: number): Promise<readonly ValidatorInfo[]> {
        const client = await this.getClient();
        try {
            const validators: ValidatorsResponse = await client.validators(height);
            return validators.validators;
        } catch (error) {
            if (error instanceof CometRpcError && error.isInvalidHeightError()) {
                this.logger.warn(
                    `validators not available for block at height ${height}`,
                );
                return [];
            }
            throw error;
        }
    }

    async getMicroblockProof(
        hash: string,
        nodeUrl: string,
    ): Promise<MicroblockProofAbciResponse> {
        const request: AbciRequest = {
            requestType: AbciRequestType.GET_MICROBLOCK_PROOF,
            hash: Utils.binaryFromHexa(hash),
        };
        const abciResponse = await this.client.abciQuery(request, nodeUrl);
        if (abciResponse.responseType !== AbciResponseType.MICROBLOCK_PROOF) {
            throw new Error(`failed to fetch proof`);
        }
        v.parse(MicroblockProofAbciResponseSchema, abciResponse);
        return abciResponse as MicroblockProofAbciResponse;
    }

    async getAccountProof(
        accountId: string,
        nodeUrl: string,
    ): Promise<AccountProofAbciResponse> {
        const request: AbciRequest = {
            requestType: AbciRequestType.GET_ACCOUNT_PROOF,
            accountId: Utils.binaryFromHexa(accountId),
        };
        const abciResponse = await this.client.abciQuery(request, nodeUrl);
        if (abciResponse.responseType !== AbciResponseType.ACCOUNT_PROOF) {
            throw new Error(`failed to fetch proof`);
        }
        v.parse(AccountProofAbciResponseSchema, abciResponse);
        return abciResponse as AccountProofAbciResponse;
    }

    private unexpectedAbciResponse(abciResponse: AbciResponse, expectedType: number) {
        if (abciResponse.responseType !== expectedType) {
            this.logger.error(`unexpected ABCI response (expecting type ${expectedType}): ${JSON.stringify(abciResponse)}`);
            return true;
        }
        return false;
    }
}
