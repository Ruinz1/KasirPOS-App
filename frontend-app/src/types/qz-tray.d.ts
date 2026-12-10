/**
 * Deklarasi minimal untuk paket `qz-tray` (tidak menyertakan tipe sendiri).
 * Hanya bagian API yang dipakai di src/lib/qzPrinter.ts.
 */
declare module 'qz-tray' {
    interface QzConfig {
        readonly __qzConfig?: never;
    }

    interface QzRawData {
        type: 'raw';
        format: 'command';
        flavor: 'plain';
        data: string;
    }

    const qz: {
        version: string;
        websocket: {
            isActive(): boolean;
            connect(options?: { retries?: number; delay?: number }): Promise<void>;
            disconnect(): Promise<void>;
            setClosedCallbacks(cb: (evt: unknown) => void): void;
        };
        printers: {
            find(query?: string): Promise<string | string[]>;
            getDefault(): Promise<string>;
        };
        configs: {
            create(printer: string, options?: Record<string, unknown>): QzConfig;
        };
        print(config: QzConfig, data: Array<QzRawData | string>): Promise<void>;
        security: {
            setCertificatePromise(
                handler: (resolve: (cert: string) => void, reject: (err: unknown) => void) => void,
                options?: { rejectOnFailure?: boolean },
            ): void;
            setSignaturePromise(
                factory: (toSign: string) => (resolve: (sig: string) => void, reject: (err: unknown) => void) => void,
            ): void;
            setSignatureAlgorithm(algorithm: 'SHA1' | 'SHA256' | 'SHA512'): void;
        };
    };

    export default qz;
}
