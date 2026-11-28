import React, { createContext, useContext, useEffect, useId, useRef, type HTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { cn } from "../utils/cn";

export type ModalSize = "sm" | "md" | "lg" | "xl" | "full";
export type ModalPresentation = "dialog" | "drawer" | "popover";

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  headerActions?: React.ReactNode;
  size?: ModalSize;
  presentation?: ModalPresentation;
  ariaLabel?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  showCloseButton?: boolean;
}

const sizeStyles: Record<ModalSize, string> = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-3xl",
  xl: "max-w-5xl",
  full: "max-w-[96vw]",
};

const emptySubscribe = () => () => {};
const ModalDepthContext = createContext(0);
let openModalCount = 0;
let originalBodyOverflow = "";

const getTopmostModal = () => Array.from(document.querySelectorAll<HTMLDivElement>("[data-shared-modal]"))
  .sort((a, b) => Number(a.dataset.modalDepth) - Number(b.dataset.modalDepth))
  .at(-1);

/** Viewport-bounded dialog with independently scrolling content and pinned actions. */
export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  headerActions,
  size = "md",
  presentation = "dialog",
  ariaLabel,
  children,
  footer,
  className,
  showCloseButton = true,
}) => {
  const modalDepth = useContext(ModalDepthContext);
  const mounted = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const titleId = useId();
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen || !mounted || !dialogRef.current) return;

    const dialog = dialogRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const getFocusable = () => Array.from(dialog.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((element) =>
      element.tabIndex >= 0 &&
      !element.closest(".hidden, [hidden], [inert], [aria-hidden='true']") &&
      window.getComputedStyle(element).display !== "none" &&
      window.getComputedStyle(element).visibility !== "hidden"
    );

    if (getTopmostModal() === overlayRef.current) {
      (getFocusable()[0] || dialog).focus();
    }
    if (openModalCount === 0) {
      originalBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    openModalCount += 1;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (getTopmostModal() !== overlayRef.current) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      } else if (e.key === "Tab") {
        const focusable = getFocusable();
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first || !last) {
          e.preventDefault();
          dialog.focus();
        } else if (e.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      openModalCount -= 1;
      if (openModalCount === 0) document.body.style.overflow = originalBodyOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [isOpen, mounted]);

  if (!isOpen && presentation !== "drawer") return null;

  const modalContent = (
    <ModalDepthContext.Provider value={modalDepth + 1}>
    <div
      ref={overlayRef}
      data-shared-modal={isOpen ? "" : undefined}
      data-modal-depth={modalDepth}
      role={isOpen ? "dialog" : undefined}
      aria-modal={isOpen ? true : undefined}
      aria-label={ariaLabel}
      aria-labelledby={title && !ariaLabel ? titleId : undefined}
      aria-hidden={!isOpen || undefined}
      inert={!isOpen}
      style={{ zIndex: 100 + modalDepth }}
      className={cn(
        "fixed inset-0 z-[100] overflow-y-auto overflow-x-hidden flex",
        presentation === "drawer"
          ? "items-stretch justify-end"
          : presentation === "popover"
            ? "items-start justify-center sm:justify-end p-3 sm:pt-16 sm:pr-4 sm:pb-4 sm:pl-4 animate-fadeIn"
            : "items-center justify-center p-3 sm:p-5 md:p-6 animate-fadeIn",
        !isOpen && "pointer-events-none"
      )}
    >
      {/* Semi-transparent backdrop blur */}
      <div
        className={cn("fixed inset-0 bg-stone-900/60 backdrop-blur-xs transition-opacity duration-300", !isOpen && "opacity-0")}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal Dialog Card: strictly bounded within viewport height to prevent boundary cutoffs */}
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={cn(
          "relative z-10 w-full bg-white card-shadow border border-stone-200/90 shadow-2xl flex flex-col overflow-hidden",
          presentation === "drawer"
            ? "h-[100dvh] transition-transform duration-300 ease-out"
            : "rounded-2xl sm:rounded-3xl animate-fadeInUp",
          presentation === "popover"
            ? "max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-5rem)]"
            : presentation === "dialog"
              ? "max-h-[calc(100dvh-2rem)] sm:max-h-[calc(100dvh-3.5rem)]"
              : undefined,
          sizeStyles[size],
          className
        )}
        style={presentation === "drawer" ? { transform: isOpen ? "translateX(0)" : "translateX(100%)" } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Modal Header */}
        {(title || showCloseButton || headerActions) && (
          <ModalHeader>
            <div className="min-w-0 flex-1">
              {title && (
                <h3 id={titleId} className="font-extrabold text-sm sm:text-lg text-stone-900 leading-snug break-words">
                  {title}
                </h3>
              )}
              {subtitle && <p className="text-xs text-stone-500 mt-0.5 leading-normal break-words">{subtitle}</p>}
            </div>

            {showCloseButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="w-8 h-8 rounded-full flex items-center justify-center text-stone-400 hover:text-stone-700 hover:bg-stone-200/60 transition-colors cursor-pointer shrink-0"
              >
                ✕
              </button>
            )}
            {headerActions && (
              <div className="w-full flex flex-wrap items-center gap-2">
                {headerActions}
              </div>
            )}
          </ModalHeader>
        )}

        {/* In-Page Scrollable Body with custom-scrollbar & safe padding */}
        <ModalBody>
          {children}
        </ModalBody>

        {/* Optional Sticky Footer */}
        {footer && (
          <ModalFooter className={presentation === "drawer" ? "max-h-[50dvh]" : undefined}>
            {footer}
          </ModalFooter>
        )}
      </div>
    </div>
    </ModalDepthContext.Provider>
  );

  if (mounted && typeof document !== "undefined" && document.body) {
    return createPortal(modalContent, document.body);
  }

  return modalContent;
};

export const ModalHeader: React.FC<HTMLAttributes<HTMLDivElement>> = ({ className, children, ...props }) => (
  <div className={cn("p-3.5 sm:p-5 border-b border-stone-100 flex flex-wrap items-center justify-between gap-3 sm:gap-4 bg-stone-50/90 rounded-t-2xl sm:rounded-t-3xl shrink-0 max-h-[40dvh] overflow-y-auto", className)} {...props}>
    {children}
  </div>
);

export const ModalBody: React.FC<HTMLAttributes<HTMLDivElement>> = ({ className, children, ...props }) => (
  <div className={cn("overflow-y-auto overflow-x-hidden overscroll-contain flex-1 min-h-0 custom-scrollbar p-4 sm:p-6", className)} {...props}>
    {children}
  </div>
);

export const ModalFooter: React.FC<HTMLAttributes<HTMLDivElement>> = ({ className, children, ...props }) => (
  <div className={cn("p-3.5 sm:p-5 border-t border-stone-100 bg-stone-50/90 rounded-b-2xl sm:rounded-b-3xl shrink-0 flex flex-wrap items-center justify-end gap-2 max-h-[30dvh] overflow-y-auto", className)} {...props}>
    {children}
  </div>
);

// Compound Component Pattern Attachment
export interface ModalComponent extends React.FC<ModalProps> {
  Header: typeof ModalHeader;
  Body: typeof ModalBody;
  Footer: typeof ModalFooter;
}

const CompoundModal = Modal as ModalComponent;
CompoundModal.Header = ModalHeader;
CompoundModal.Body = ModalBody;
CompoundModal.Footer = ModalFooter;

export default CompoundModal;
