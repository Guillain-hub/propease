"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from "pdfjs-dist";

export function LeaseAgreementPdfPreview({
  src,
  onReady,
  openLabel = "View agreement preview",
}: {
  src: string;
  onReady: (ready: boolean) => void;
  openLabel?: string;
}) {
  const documentRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pdfDocument, setPdfDocument] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    setPdfDocument(null);
    setPageCount(0);
    setPageNumber(1);
    setIsOpen(true);
    setLoading(true);
    setError("");
    onReady(false);

    async function loadPdf() {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        if (cancelled) return;

        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();

        const response = await fetch(src);
        if (!response.ok) {
          throw new Error(`The agreement PDF could not be loaded (${response.status}).`);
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
          throw new Error("The generated agreement contains no pages.");
        }
        setPdfDocument(pdf);
        setPageCount(pdf.numPages);
      } catch (renderError) {
        if (cancelled) return;
        setLoading(false);
        setError(
          renderError instanceof Error
            ? renderError.message
            : "The agreement preview could not be displayed.",
        );
        onReady(false);
      }
    }

    void loadPdf();

    return () => {
      cancelled = true;
      if (loadingTask) void loadingTask.destroy();
    };
  }, [onReady, src]);

  useEffect(() => {
    if (!pdfDocument || !isOpen) return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;
    const canvas = canvasRef.current;
    const documentContainer = documentRef.current;
    if (!canvas || !documentContainer) return;

    setLoading(true);
    setError("");
    onReady(false);

    async function renderPage(
      currentPdfDocument: PDFDocumentProxy,
      currentCanvas: HTMLCanvasElement,
      currentDocumentContainer: HTMLDivElement,
    ) {
      try {
        const page = await currentPdfDocument.getPage(pageNumber);
        if (cancelled) return;

        const unscaledViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(
          (currentDocumentContainer.clientWidth || 760) / unscaledViewport.width,
          1.5,
        );
        const viewport = page.getViewport({ scale });
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);
        const context = currentCanvas.getContext("2d");
        if (!context) {
          throw new Error("This browser could not render the agreement preview.");
        }

        currentCanvas.width = Math.ceil(viewport.width * outputScale);
        currentCanvas.height = Math.ceil(viewport.height * outputScale);
        currentCanvas.style.width = `${viewport.width}px`;
        currentCanvas.style.height = `${viewport.height}px`;
        currentCanvas.setAttribute(
          "aria-label",
          `Agreement preview, page ${pageNumber} of ${pageCount}`,
        );

        renderTask = page.render({
          canvasContext: context,
          viewport,
          transform: [outputScale, 0, 0, outputScale, 0, 0],
        });
        await renderTask.promise;
        if (!cancelled) {
          setLoading(false);
          onReady(true);
        }
      } catch (renderError) {
        if (cancelled) return;
        setLoading(false);
        setError(
          renderError instanceof Error
            ? renderError.message
            : "The agreement preview could not be displayed.",
        );
        onReady(false);
      }
    }

    void renderPage(pdfDocument, canvas, documentContainer);

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [isOpen, onReady, pageCount, pageNumber, pdfDocument]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
      if (event.key === "ArrowLeft") {
        setPageNumber((current) => Math.max(1, current - 1));
      }
      if (event.key === "ArrowRight") {
        setPageNumber((current) => Math.min(pageCount, current + 1));
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, pageCount]);

  const popup = isOpen ? (
    <div
      className="lease-agreement-pdf-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setIsOpen(false);
      }}
    >
      <section
        className="lease-agreement-pdf-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lease-agreement-pdf-title"
      >
        <header className="lease-agreement-pdf-header">
          <div>
            <h2 id="lease-agreement-pdf-title">Agreement preview</h2>
            <p>Review each page before sending the lease.</p>
          </div>
          <button
            type="button"
            className="lease-agreement-pdf-close"
            aria-label="Close agreement preview"
            onClick={() => setIsOpen(false)}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="lease-agreement-pdf-document" ref={documentRef}>
          {loading && (
            <p className="lease-agreement-pdf-status" role="status">
              {pdfDocument ? "Rendering page…" : "Loading agreement…"}
            </p>
          )}
          {error && (
            <p className="lease-agreement-pdf-error" role="alert">{error}</p>
          )}
          <canvas
            className="lease-agreement-pdf-page"
            ref={canvasRef}
            role="img"
            hidden={loading || Boolean(error)}
          />
        </div>
        <footer className="lease-agreement-pdf-controls">
          <button
            type="button"
            aria-label="Previous page"
            onClick={() => setPageNumber((current) => Math.max(1, current - 1))}
            disabled={loading || Boolean(error) || pageNumber <= 1}
          >
            <ChevronLeft size={18} aria-hidden="true" />
            <span>Previous</span>
          </button>
          <span aria-live="polite">
            Page {pageCount ? pageNumber : 0} of {pageCount}
          </span>
          <button
            type="button"
            aria-label="Next page"
            onClick={() =>
              setPageNumber((current) => Math.min(pageCount, current + 1))
            }
            disabled={loading || Boolean(error) || pageNumber >= pageCount}
          >
            <span>Next</span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </footer>
      </section>
    </div>
  ) : null;

  return (
    <>
      <button
        type="button"
        className="lease-agreement-preview-open"
        onClick={() => setIsOpen(true)}
        disabled={!pdfDocument}
      >
        {openLabel}{pageCount ? ` (${pageCount} pages)` : ""}
      </button>
      {typeof document !== "undefined" && popup
        ? createPortal(popup, document.body)
        : null}
    </>
  );
}
