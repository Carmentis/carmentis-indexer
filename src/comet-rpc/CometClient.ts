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

    /**
     * Converts an ISO 8601 date string to a { milliseconds, nanoseconds } object
     */
    static parseTimestamp(value: string | null | undefined): {
        milliseconds: number;
        nanoseconds: number;
    } {
        if (value === undefined || value === null) {
            return { milliseconds: 0, nanoseconds: 0 };
        }

        // NB: with Node >= 26, this could be done with the Temporal API:
        // const instant = Temporal.Instant.from(value);
        // const milliseconds = instant.epochMilliseconds;
        // const nanoseconds = Number(instant.epochNanoseconds % 1_000_000n);
        const match = /^(.+?)(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
        if (!match) {
            throw new Error(`Invalid timestamp: ${value}`);
        }

        const [, date, fraction = '', timezone] = match;
        const paddedFraction = fraction.padEnd(9, '0');
        const milliseconds = Date.parse(`${date}${timezone}`) + Number(paddedFraction.slice(0, 3));
        const nanoseconds = Number(paddedFraction.slice(3, 9));

        if (!Number.isFinite(milliseconds)) {
            throw new Error(`Invalid timestamp: ${value}`);
        }

        return { milliseconds, nanoseconds };
    }

    /**
     * Converts a base64-encoded signature to a hexa string
     */
    static signatureToHexa(sig: string | null | undefined) {
        // CometBFT sends `"signature": null` for absent validators (BLOCK_ID_FLAG_ABSENT)
        const bytes: Uint8Array = sig !== undefined && sig !== null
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
        catch (error: any) {
            if (error?.name === 'AbortError') {
                throw new Error(`Request timeout after ${timeoutMs}ms`)
            }
            if (error?.cause?.code === 'ECONNREFUSED' || error?.code === 'ECONNREFUSED') {
                throw new Error(`Connection refused`);
            }
            throw error;
        }
        finally {
            clearTimeout(timeout);
        }
    }
}
