import { Injectable } from "@nestjs/common";
import { Search } from "../dto/response-interface.dto";
import { AccountEntity } from "../entities/account.entity";
import { ApplicationEntity } from "../entities/application.entity";
import { BlockEntity } from "../entities/block.entity";
import { MicroblockEntity } from "../entities/microblock.entity";
import { OrganizationEntity } from "../entities/organization.entity";
import { ValidatorNodeEntity } from "../entities/validator-node.entity";
import { VirtualBlockchainEntity } from "../entities/virtual-blockchain.entity";
import { SearchObjectType } from "../dto/query-interface.dto";
import { NodeStatusService } from "./node-status.service";

const NAME_MIN_LENGTH = 3;

@Injectable()
export class SearchService {
    constructor(
        private readonly nodeStatusService: NodeStatusService,
    ) {}

    static isInteger(str: string) {
        return /^(0|[1-9][0-9]*)$/.test(str);
    }

    static isHexa(str: string, length: number) {
        return new RegExp(`^[0-9A-Z]{${length}}$`, "i").test(str);
    }

    static isBase64(str: string) {
        return /^[0-9A-Z+/]+={0,3}$/i.test(str);
    }

    static isCarmentisKey(str: string) {
        return /^(sig:\w+:pk|did:jwk):/i.test(str);
    }

    static truncate(str: string) {
        if (str.length > 64) {
            return str.slice(0, 64) + "...";
        }
        return str;
    }

    static take(items: Search[], limit: number) {
        return Math.max(0, limit - items.length);
    }

    async searchAccounts(q: string, items: Search[], limit: number) {
        if (
            SearchService.isHexa(q, 64) &&
            SearchService.take(items, limit) > 0
        ) {
            const item = await AccountEntity.findOne({
                where: { id: q },
            });
            if (item !== null) {
                items.push({
                    type: SearchObjectType.ACCOUNT,
                    id: item.id,
                    matchedFieldName: "id",
                    matchedFieldValue: item.id,
                });
            }
        }
        if (
            SearchService.isCarmentisKey(q) &&
            SearchService.take(items, limit) > 0
        ) {
            const item = await AccountEntity.findOne({
                where: { publicKey: q },
            });
            if (item !== null) {
                items.push({
                    type: SearchObjectType.ACCOUNT,
                    id: item.id,
                    matchedFieldName: "public key",
                    matchedFieldValue: SearchService.truncate(item.publicKey),
                });
            }
        }
    }

    async searchApplications(q: string, items: Search[], limit: number) {
        if (q.length >= NAME_MIN_LENGTH) {
            const res = await ApplicationEntity.createQueryBuilder("e")
                .where("e.name LIKE :q", {
                    q: `%${q}%`,
                })
                .take(SearchService.take(items, limit))
                .getMany();
            for (const item of res) {
                items.push({
                    type: SearchObjectType.APPLICATION,
                    id: item.virtualBlockchainId,
                    matchedFieldName: "name",
                    matchedFieldValue: item.name,
                });
            }
        }
        if (
            SearchService.isHexa(q, 64) &&
            SearchService.take(items, limit) > 0
        ) {
            const item = await ApplicationEntity.findOne({
                where: { virtualBlockchainId: q },
            });
            if (item !== null) {
                items.push({
                    type: SearchObjectType.APPLICATION,
                    id: item.virtualBlockchainId,
                    matchedFieldName: "virtualBlockchainId",
                    matchedFieldValue: item.virtualBlockchainId,
                });
            }
        }
    }

    async searchBlocks(q: string, items: Search[], limit: number) {
        if (
            SearchService.isInteger(q) &&
            SearchService.take(items, limit) > 0
        ) {
            const item = await BlockEntity.findOne({
                where: { height: parseInt(q, 10) },
            });
            if (item !== null) {
                items.push({
                    type: SearchObjectType.BLOCK,
                    id: item.height.toString(),
                    matchedFieldName: "height",
                    matchedFieldValue: item.height.toString(),
                });
            }
        }
        if (
            SearchService.isHexa(q, 64) &&
            SearchService.take(items, limit) > 0
        ) {
            const item = await BlockEntity.findOne({
                where: { hash: q },
            });
            if (item !== null) {
                items.push({
                    type: SearchObjectType.BLOCK,
                    id: item.height.toString(),
                    matchedFieldName: "hash",
                    matchedFieldValue: item.hash,
                });
            }
        }
    }

    async searchMicroblocks(q: string, items: Search[], limit: number) {
        if (
            SearchService.isHexa(q, 64) &&
            SearchService.take(items, limit) > 0
        ) {
            const item = await MicroblockEntity.findOne({
                where: { hash: q },
            });
            if (item !== null) {
                items.push({
                    type: SearchObjectType.MICROBLOCK,
                    id: item.hash,
                    matchedFieldName: "hash",
                    matchedFieldValue: item.hash,
                });
            }
        }
    }

    async searchNodes(q: string, items: Search[], limit: number) {
        const matchesByMoniker = this.nodeStatusService.findByMoniker(q);
        for (const { id, moniker } of matchesByMoniker) {
            items.push({
                type: SearchObjectType.NODE,
                id,
                matchedFieldName: "moniker",
                matchedFieldValue: moniker,
            });
        }
        if (
            SearchService.isHexa(q, 64) &&
            SearchService.take(items, limit) > 0
        ) {
            const item = await ValidatorNodeEntity.findOne({
                where: { virtualBlockchainId: q },
            });
            if (item !== null) {
                items.push({
                    type: SearchObjectType.NODE,
                    id: item.virtualBlockchainId,
                    matchedFieldName: "virtualBlockchainId",
                    matchedFieldValue: item.virtualBlockchainId,
                });
            }
        }
        if (
            SearchService.isBase64(q) &&
            SearchService.take(items, limit) > 0
        ) {
            const item = await ValidatorNodeEntity.findOne({
                where: { cometPublicKey: q },
            });
            if (item !== null) {
                items.push({
                    type: SearchObjectType.NODE,
                    id: item.virtualBlockchainId,
                    matchedFieldName: "public key",
                    matchedFieldValue: SearchService.truncate(item.cometPublicKey),
                });
            }
        }
    }

    async searchOrganizations(q: string, items: Search[], limit: number) {
        if (q.length >= NAME_MIN_LENGTH) {
            const res = await OrganizationEntity.createQueryBuilder("e")
                .where("e.name LIKE :q", {
                    q: `%${q}%`,
                })
                .take(SearchService.take(items, limit))
                .getMany();
            for (const item of res) {
                items.push({
                    type: SearchObjectType.ORGANIZATION,
                    id: item.virtualBlockchainId,
                    matchedFieldName: "name",
                    matchedFieldValue: item.name,
                });
            }
        }
        if (
            SearchService.isHexa(q, 64) &&
            SearchService.take(items, limit) > 0
        ) {
            const item = await OrganizationEntity.findOne({
                where: { virtualBlockchainId: q },
            });
            if (item !== null) {
                items.push({
                    type: SearchObjectType.ORGANIZATION,
                    id: item.virtualBlockchainId,
                    matchedFieldName: "virtualBlockchainId",
                    matchedFieldValue: item.virtualBlockchainId,
                });
            }
        }
    }

    async searchVirtualBlockchains(q: string, items: Search[], limit: number) {
        if (
            SearchService.isHexa(q, 64) &&
            SearchService.take(items, limit) > 0
        ) {
            const item = await VirtualBlockchainEntity.findOne({
                where: { virtualBlockchainId: q },
            });
            if (item !== null) {
                items.push({
                    type: SearchObjectType.VIRTUAL_BLOCKCHAIN,
                    id: item.virtualBlockchainId,
                    matchedFieldName: "virtualBlockchainId",
                    matchedFieldValue: item.virtualBlockchainId,
                });
            }
        }
    }
}
