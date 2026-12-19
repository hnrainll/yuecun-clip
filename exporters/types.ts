import type { ProxyImageFetcher } from "../core/assets";
import type { ReadingDocument } from "../core/ir";

export type ExporterId = "html" | "pdf-paper" | "pdf-long";

export const MESSAGE_EXPORT = "x-pdf:export";

export interface ExportContext {
  doc: Document;
  pageHostname: string;
  proxyFetch?: ProxyImageFetcher;
  onProgress?: (label: string) => void;
}

export interface DocumentExporter {
  readonly id: ExporterId;
  readonly label: string;
  export(reading: ReadingDocument, ctx: ExportContext): Promise<boolean>;
}
