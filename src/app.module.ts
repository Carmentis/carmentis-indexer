import { Module } from "@nestjs/common";
import { AppController } from "./app.controller";
import { AppService } from "./services/app.service";
import { SyncService } from "./services/sync.service";
import { SyncStateService } from "./services/sync-state.service";
import { ExchangeRatesService } from "./services/exchange-rates.service";
import { CometbftApiService } from "./services/cometbft-api.service";
import { StateCommitService } from "./services/state-commit.service";
import { MicroblockStorageService } from "./services/microblock-storage.service";
import { QueryService } from "./services/query.service";
import { SearchService } from "./services/search.service";
import { NodeStatusService } from "./services/node-status.service";
import { NodeRewardService } from "./services/node-reward.service";
import { VirtualBlockchainService } from "./services/virtual-blockchain.service";
import { AccountBackupService } from "./services/account-backup.service";
import { TypeOrmModule } from "@nestjs/typeorm";
import { VirtualBlockchainEntity } from "./entities/virtual-blockchain.entity";
import {
    AccountEntity,
    AccountHistoryEntity,
    EscrowLockEntity,
    VestingLockEntity,
    StakingLockEntity,
} from "./entities/account.entity";
import { ApplicationEntity } from "./entities/application.entity";
import { BlockEntity, BlockSignatureEntity } from "./entities/block.entity";
import { ChainEntity } from "./entities/chain.entity";
import { MicroblockEntity } from "./entities/microblock.entity";
import { MicroblockStatsEntity } from "./entities/microblock-stats.entity";
import { MicroblockFileEntity } from "./entities/microblock-file.entity";
import { OrganizationEntity } from "./entities/organization.entity";
import { ValidatorNodeEntity } from "./entities/validator-node.entity";
import { ValidatorStatsEntity } from "./entities/validator-stats.entity";
import { VotingPowerEntity } from "./entities/voting-power.entity";
import { CustomSectionEntity } from "./entities/custom-section.entity";
import { ExchangeRateEntity } from "./entities/exchange-rate.entity";

const entities = [
    AccountEntity,
    AccountHistoryEntity,
    EscrowLockEntity,
    VestingLockEntity,
    StakingLockEntity,
    ApplicationEntity,
    BlockEntity,
    BlockSignatureEntity,
    ChainEntity,
    MicroblockEntity,
    MicroblockStatsEntity,
    MicroblockFileEntity,
    OrganizationEntity,
    ValidatorNodeEntity,
    ValidatorStatsEntity,
    VirtualBlockchainEntity,
    VotingPowerEntity,
    CustomSectionEntity,
    ExchangeRateEntity,
];

@Module({
    imports: [
        TypeOrmModule.forFeature(entities),
        TypeOrmModule.forRoot({
            type: "better-sqlite3",
            database: "data/db/db.sqlite",
            entities: entities,
            synchronize: true,
            maxQueryExecutionTime: 500,
            logging: ["schema", "error"],
        }),
    ],
    controllers: [AppController],
    providers: [
        AppService,
        SyncService,
        SyncStateService,
        ExchangeRatesService,
        CometbftApiService,
        StateCommitService,
        QueryService,
        SearchService,
        MicroblockStorageService,
        NodeStatusService,
        NodeRewardService,
        VirtualBlockchainService,
        AccountBackupService,
    ],
})
export class AppModule {}
