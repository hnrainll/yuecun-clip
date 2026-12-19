import { htmlExporter } from "./html";
import { pdfLongExporter, pdfPaperExporter } from "./pdf";
import type { DocumentExporter, ExporterId } from "./types";

export const EXPORTERS: readonly DocumentExporter[] = [
  htmlExporter,
  pdfPaperExporter,
  pdfLongExporter,
];

export function getExporter(id: ExporterId | string): DocumentExporter | undefined {
  return EXPORTERS.find((exporter) => exporter.id === id);
}
