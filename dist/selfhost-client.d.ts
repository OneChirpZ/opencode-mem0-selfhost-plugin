type JsonRecord = Record<string, any>;
export interface SelfHostMemoryClientOptions {
    apiKey?: string;
    host?: string;
    defaultUserId?: string;
    defaultAppId?: string;
}
export declare class SelfHostMemoryClient {
    private readonly apiKey?;
    private readonly host;
    private readonly defaultUserId?;
    private readonly defaultAppId?;
    readonly client: {
        get: (path: string) => Promise<{
            data: any;
        }>;
    };
    constructor(options?: SelfHostMemoryClientOptions);
    add(messages: Array<{
        role: string;
        content: string;
    }>, options?: JsonRecord): Promise<any>;
    search(query: string, options?: JsonRecord): Promise<any>;
    getAll(options?: JsonRecord): Promise<any>;
    get(id: string): Promise<any>;
    update(id: string, options: {
        text?: string;
        metadata?: JsonRecord;
    }): Promise<any>;
    delete(id: string): Promise<any>;
    deleteAll(options?: JsonRecord): Promise<any>;
    deleteUsers(_options?: JsonRecord): Promise<any>;
    users(_options?: JsonRecord): Promise<any>;
    getProject(_options?: JsonRecord): Promise<any>;
    updateProject(_options?: JsonRecord): Promise<any>;
    private request;
}
export {};
