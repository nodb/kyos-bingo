import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';

// closeX: 제목 줄 오른쪽에 X 닫기 버튼 (참가자 화면의 이름 고르기·결과 창)
export function Modal({ open, onClose, title, children, actions, closeX, className }) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className={`modal${className ? ` ${className}` : ''}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        {closeX ? (
          <div className="modal-head">
            {title && <h3 className="modal-title">{title}</h3>}
            <button className="modal-x" onClick={onClose} aria-label="닫기"><Icon name="x" size={20} /></button>
          </div>
        ) : title && <h3 className="modal-title">{title}</h3>}
        <div className="modal-body">{children}</div>
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  );
}

export function useToasts() {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((text, kind = 'info', ms = 2600) => {
    const id = Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
  }, []);
  return [toasts, push];
}

export function Toasts({ toasts }) {
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>{t.text}</div>
      ))}
    </div>
  );
}

export function QR({ url, size = 220 }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(url, { width: size * 2, margin: 1 }).then(setSrc).catch(() => setSrc(''));
  }, [url, size]);
  return src ? <img className="qr" src={src} width={size} height={size} alt="참가 QR 코드" /> : null;
}

export function useDebouncedCallback(fn, ms) {
  const t = useRef(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => () => clearTimeout(t.current), []);
  return useMemo(() => {
    const run = (...args) => {
      clearTimeout(t.current);
      t.current = setTimeout(() => fnRef.current(...args), ms);
    };
    run.cancel = () => clearTimeout(t.current);
    return run;
  }, [ms]);
}

/* 선 아이콘 (lucide 경로, ISC 라이선스). 크기 16px · 선 1.75 · 글자색을 따라가요 */
const ICON_PATHS = {
  alert: <><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4" /><path d="M12 17h.01" /></>,
  check: <path d="M20 6 9 17l-5-5" />,
  plus: <><path d="M5 12h14" /><path d="M12 5v14" /></>,
  minus: <path d="M5 12h14" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  trophy: <><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" /><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" /><path d="M4 22h16" /><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" /><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" /><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" /></>,
  shuffle: <><path d="m18 14 4 4-4 4" /><path d="m18 2 4 4-4 4" /><path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-7.6a4 4 0 0 1 3.3-1.7H22" /><path d="M2 6h1.972a4 4 0 0 1 3.6 2.2" /><path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45" /></>,
  file: <><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /></>,
  search: <><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></>,
  list: <><path d="M3 12h.01" /><path d="M3 18h.01" /><path d="M3 6h.01" /><path d="M8 12h13" /><path d="M8 18h13" /><path d="M8 6h13" /></>,
  'chevron-right': <path d="m9 18 6-6-6-6" />,
  'chevron-left': <path d="m15 18-6-6 6-6" />,
  refresh: <><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" /></>,
};

export function Icon({ name, size = 16 }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICON_PATHS[name]}
    </svg>
  );
}

/** 주의 문구: 금색 글자 + 경고 아이콘 */
export function Warn({ children, as: Tag = 'div' }) {
  return <Tag className="warn"><Icon name="alert" />{children}</Tag>;
}

export const memberTitle =(m) => (m ? `${m.name}${m.position ? ` ${m.position}` : ''}` : '?');
export const memberFull = (m) => (m ? `${memberTitle(m)}${m.dept ? ` · ${m.dept}` : ''}` : '?');

/** 로고 마크: 3×3 빙고판 모양 (가운데 대각선이 채워진 모습) */
export function BrandMark({ size = 56 }) {
  const on = [0, 4, 8];
  return (
    <div className="brand-mark" style={{ width: size, height: size, padding: Math.round(size * 0.15), gap: Math.round(size * 0.07) }} aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => <span key={i} className={on.includes(i) ? 'on' : ''} />)}
    </div>
  );
}
