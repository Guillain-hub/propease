"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from "pdfjs-dist";

export function TenantLeaseDocument({ src }: { src: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pdfDocument, setPdfDocument] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;

    setPdfDocument(null);
    setPageCount(0);
    setPageNumber(1);
    setLoading(true);
    setError("");

    async function loadPdf() {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        if (cancelled) return;

        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();

        const response = await fetch(src, { cache: "no-store" });
        if (!response.ok) {
          throw new Error(`The lease document could not be loaded (${response.status}).`);
        }

        const data = new Uint8Array(await response.arrayBuffer());
        if (cancelled) return;

        loadingTask = pdfjs.getDocument({ data });
        const pdf = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        if (pdf.numPages < 1) {
          throw new Error("The lease document contains no pages.");
        }

        setPdfDocument(pdf);
        setPageCount(pdf.numPages);
      } catch (loadError) {
        if (cancelled) return;
        setLoading(false);
        setError(loadError instanceof Error ? loadError.message : "The lease document could not be displayed.");
      }
    }

    void loadPdf();

    return () => {
      cancelled = true;
      if (loadingTask) void loadingTask.destroy();
    };
  }, [src]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateSize = () => setContainerWidth(container.clientWidth);
    updateSize();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(updateSize);
      observer.observe(container);
      return () => observer.disconnect();
    }

    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, []);

  useEffect(() => {
    if (!pdfDocument || !pageCount || !containerWidth) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const documentToRender = pdfDocument;
    const currentCanvas = canvas;
    let cancelled = false;
    let renderTask: RenderTask | null = null;
    setLoading(true);
    setError("");
    canvas.width = 0;
    canvas.height = 0;

    async function renderPage() {
      try {
        const page = await documentToRender.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(
          Math.min(containerWidth, 1000) / baseViewport.width,
          1.7,
        );
        const viewport = page.getViewport({ scale });
        const outputScale = Math.min((window.devicePixelRatio || 1) * 1.5, 3);
        const context = currentCanvas.getContext("2d");
        if (!context) throw new Error("This browser could not render the lease document.");

        currentCanvas.width = Math.ceil(viewport.width * outputScale);
        currentCanvas.height = Math.ceil(viewport.height * outputScale);
        currentCanvas.style.width = `${viewport.width}px`;
        currentCanvas.style.height = `${viewport.height}px`;
        currentCanvas.setAttribute("aria-label", `Lease agreement page ${pageNumber} of ${pageCount}`);

        renderTask = page.render({
          canvasContext: context,
          viewport,
          transform: [outputScale, 0, 0, outputScale, 0, 0],
        });
        await renderTask.promise;
        if (cancelled) return;
        setLoading(false);
      } catch (renderError) {
        if (cancelled) return;
        setLoading(false);
        setError(renderError instanceof Error ? renderError.message : "The lease document could not be displayed.");
      }
    }

    void renderPage();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [containerWidth, pageCount, pageNumber, pdfDocument]);

  return (
    <div className="tenant-review-document-preview">
      <nav className="tenant-review-document-pagination" aria-label="Lease document pages">
        <button
          type="button"
          onClick={() => setPageNumber((current) => Math.max(1, current - 1))}
          disabled={loading || pageNumber <= 1}
        >
          <ChevronLeft size={17} aria-hidden="true" />
          Previous
        </button>
        <span aria-live="polite">
          {pageCount ? `Page ${pageNumber} of ${pageCount}` : "Loading pages"}
        </span>
        <button
          type="button"
          onClick={() => setPageNumber((current) => Math.min(pageCount, current + 1))}
          disabled={loading || pageNumber >= pageCount}
        >
          Next
          <ChevronRight size={17} aria-hidden="true" />
        </button>
      </nav>
      <div className="tenant-review-document-stage" ref={containerRef}>
        {loading && (
          <p className="tenant-review-document-status" role="status">
            {pdfDocument ? "Rendering page…" : "Loading lease document…"}
          </p>
        )}
        {error && <p className="tenant-review-document-error" role="alert">{error}</p>}
        <canvas
          className="tenant-review-document-page"
          ref={canvasRef}
          hidden={loading || Boolean(error)}
          role="img"
          aria-label={`Lease agreement page ${pageNumber} of ${pageCount}`}
        />
      </div>
    </div>
  );
}
