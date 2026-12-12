export class CometRpcError extends Error {
    constructor(
        public readonly code: number,
        message: string,
        public readonly data?: string,
    ) {
        super(message);
        this.name = 'CometRpcError';
    }

    isInvalidHeightError() {
        return this.code === -32603 && this.data?.includes("lowest height");
    }
}
