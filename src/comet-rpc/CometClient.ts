import {
    AbciRequest,
    AbciResponse,
    AbciQueryEncoder,
    Utils,
    Base64,
} from "@cmts-dev/carmentis-sdk-core";
import type { components } from "../comet-rpc/comet-rpc";
import { CometRpcError } from "./CometRpcError";

type RpcSchema<T extends keyof components['schemas']> = components['schemas'][T];
export type CommitResponse = RpcSchema<'CommitResponse'>['result']['signed_header'];
export type StatusResponse = RpcSchema<'StatusResponse'>['result'];
export type GenesisResponse = RpcSchema<'GenesisResponse'>['result']['genesis'];
export type ValidatorsResponse = RpcSchema<'ValidatorsResponse'>['result'];
export type ValidatorInfo = RpcSchema<'ValidatorInfo'>;

const DEFAULT_TIMEOUT_MS = 30_000;

export class CometClient {
    private nodeUrl: string;

    setNodeUrl(url: string) {
        this.nodeUrl = url;
    }

    async commit(height: number): Promise<CommitResponse> {
        const res = await this.query("commit", { height });
        return res.result.signed_header;
    }

    async abciQuery(request: AbciRequest, nodeUrl?: string): Promise<AbciResponse> {
        if (nodeUrl !== undefined) {
            this.setNodeUrl(nodeUrl);
        }
        const encodedRequest = AbciQueryEncoder.encodeAbciRequest(request);
        const data = "0x" + Utils.binaryToHexa(encodedRequest);
        const res = await this.query("abci_query", { path: '"/carmentis"', data });
        const response = Base64.decodeBinary(res.result.response.value);
        const abciResponse = AbciQueryEncoder.decodeAbciResponse(response);
        return abciResponse;
    }

    async status(): Promise<StatusResponse> {
        const res = await this.query("status");
        return res.result;
    }

    async genesis(): Promise<GenesisResponse> {
        const res = await this.query("genesis");
        return res.result.genesis;
    }

    async validators(height: number): Promise<ValidatorsResponse> {
        const res = await this.query("validators", { height });
        return res.result;
    }

    static parseTimestamp(value: string | undefined): {
        milliseconds: number;
        nanoseconds: number;
    } {
        if (value === undefined) {
            return { milliseconds: 0, nanoseconds: 0 };
        }

        const match = /^(.+?)\.(\d{1,9})(Z|[+-]\d{2}:\d{2})$/.exec(value);
        if (!match) {
            throw new Error(`Invalid timestamp: ${value}`);
        }

        const [, date, fraction, timezone] = match;
        const milliseconds = Date.parse(`${date}${timezone}`) + Number(fraction.padEnd(9, '0').slice(0, 3));
        const nanoseconds = Number(fraction.padEnd(9, '0').slice(3, 9));

        return { milliseconds, nanoseconds };
    }

    static signatureToHexa(sig: string | undefined) {
        const bytes: Uint8Array = sig !== undefined
            ? Base64.decodeBinary(sig, Base64.BASE64)
            : Utils.getNullHash();
        return Utils.binaryToHexa(bytes);
    }

    private async query(
        pathname: string,
        params: Record<string, string | number> = {},
        timeoutMs = DEFAULT_TIMEOUT_MS,
    ) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        const urlObject = new URL(this.nodeUrl);
        urlObject.pathname = pathname;

        for (const [key, value] of Object.entries(params)) {
            urlObject.searchParams.append(key, String(value));
        }

        try {
            const res = await fetch(urlObject, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json; charset=UTF-8',
                    'Accept': 'application/json',
                },
                signal: controller.signal,
            });

            const data = await res.json();

            if (!res.ok) {
                if (data?.error) {
                    throw new CometRpcError(
                        data.error.code,
                        data.error.message,
                        data.error.data
                    );
                }
                throw new Error(`HTTP ${res.status}`);
            }

            return data;
        }
        catch (e: any) {
            if (e?.name === 'AbortError') {
                throw new Error(`Request timeout after ${timeoutMs}ms`)
            }
            if (e?.cause?.code === 'ECONNREFUSED' || e?.code === 'ECONNREFUSED') {
                throw new Error(`Connection refused`);
            }
            throw e;
        }
        finally {
            clearTimeout(timeout);
        }
    }
}
