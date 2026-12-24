export function runtimeFiles(kit: string): Promise<string[]>;
export function sync(kit: string, out: string): Promise<{ total: number; copied: number; removed: number }>;
export function check(kit: string, requiredModels?: readonly string[]): Promise<{ files: number; refs: number; atlases: number; models: number; problems: string[] }>;
