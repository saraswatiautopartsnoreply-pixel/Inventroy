import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

const openModals = [];

let previousBodyStyles;

export function Modal({ title, onClose, children, wide = false, className = '' }) {
  const modalId = useRef(Symbol('modal'));
  useEffect(() => {
    const id = modalId.current;
    if (!openModals.length) {
      previousBodyStyles = { overflow: document.body.style.overflow, overscroll: document.body.style.overscrollBehavior };
    }
    openModals.push(id);
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';
    return () => {
      const index = openModals.indexOf(id);
      if (index !== -1) openModals.splice(index, 1);
      if (!openModals.length && previousBodyStyles) {
        document.body.style.overflow = previousBodyStyles.overflow;
        document.body.style.overscrollBehavior = previousBodyStyles.overscroll;
        previousBodyStyles = undefined;
      }
    };
  }, []);
  useEffect(() => { const close = (event) => { if (event.key === 'Escape' && openModals.at(-1) === modalId.current) { event.preventDefault(); onClose(); } }; window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close); }, [onClose]);
  return createPortal(<div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && openModals.at(-1) === modalId.current && onClose()}><section className={`modal ${wide ? 'modal-wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-label={title}><header className="modal-header"><div><h2>{title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></header>{children}</section></div>, document.body);
}
