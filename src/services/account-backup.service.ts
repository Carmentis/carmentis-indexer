import { Injectable, Logger } from "@nestjs/common";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { AccountEntity } from "../entities/account.entity";
import { EscrowLockEntity } from "../entities/account.entity";
import { VestingLockEntity } from "../entities/account.entity";
import { StakingLockEntity } from "../entities/account.entity";

@Injectable()
export class AccountBackupService {
    private readonly logger = new Logger();

    async writeBackup(height: number) {
        const interval = parseInt(process.env['BACKUP_INTERVAL_BLOCKS'] ?? "0", 10);
        if (interval === 0 || height % interval) {
            return;
        }

        this.logger.log(`saving accounts at height ${height}`);

        const accounts = await AccountEntity.createQueryBuilder("acc")
            .leftJoinAndMapMany(
                "acc.escrowLocks",
                EscrowLockEntity,
                "escrow",
                "escrow.accountId = acc.id"
            )
            .leftJoinAndMapMany(
                "acc.vestingLocks",
                VestingLockEntity,
                "vesting",
                "vesting.accountId = acc.id"
            )
            .leftJoinAndMapMany(
                "acc.stakingLocks",
                StakingLockEntity,
                "staking",
                "staking.accountId = acc.id"
            )
            .getMany();

        const date = new Date().toISOString();
        const object = { height, date, accounts };
        const json = JSON.stringify(object);

        const filePath = `data/accounts/accounts.json`;
        await mkdir(dirname(filePath), { recursive: true });
        await writeFile(filePath, json);
    }
}
