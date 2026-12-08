"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Photo } from "@/config/site";

type Props = {
  photos: Photo[];
  startIndex: number;
  onClose: () => void;
};

const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;

/**
 * 실내 둘러보기 갤러리 (전체 화면)
 *  - 좌우 스와이프 / 화살표 버튼 / 키보드 ←→ 로 넘기기
 *  - 더블탭(더블클릭)·핀치·+/− 버튼으로 확대, 확대 상태에서 드래그로 이동
 */
export default function Gallery({ photos, startIndex, onClose }: Props) {
  const [index, setIndex] = useState(startIndex);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ startX: 0, startY: 0, moved: false, pinchDist: 0, pinchScale: 1, panX: 0, panY: 0 });
  const lastTap = useRef(0);
  const count = photos.length;

  const resetZoom = useCallback(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const go = useCallback(
    (next: number) => {
      setIndex((next + count) % count);
      resetZoom();
    },
    [count, resetZoom],
  );

  const zoomBy = useCallback((delta: number) => {
    setScale((s) => {
      const n = Math.min(MAX_SCALE, Math.max(1, s + delta));
      if (n === 1) setPan({ x: 0, y: 0 });
      return n;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(index + 1);
      else if (e.key === "ArrowLeft") go(index - 1);
      else if (e.key === "+" || e.key === "=") zoomBy(1);
      else if (e.key === "-") zoomBy(-1);
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [go, index, onClose, zoomBy]);

  const dist = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (pointers.current.size === 2) {
      g.pinchDist = dist();
      g.pinchScale = scale;
      setDragX(0);
      setDragging(false);
      return;
    }
    g.startX = e.clientX;
    g.startY = e.clientY;
    g.moved = false;
    g.panX = pan.x;
    g.panY = pan.y;
    if (scale > 1) setPanning(true);
    else setDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (pointers.current.size === 2 && g.pinchDist > 0) {
      const next = Math.min(MAX_SCALE, Math.max(1, (g.pinchScale * dist()) / g.pinchDist));
      setScale(next);
      if (next === 1) setPan({ x: 0, y: 0 });
      g.moved = true;
      return;
    }
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) g.moved = true;
    if (scale > 1) setPan({ x: g.panX + dx / scale, y: g.panY + dy / scale });
    else setDragX(dx);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (pointers.current.size > 0) return;
    g.pinchDist = 0;
    setPanning(false);
    setDragging(false);

    if (scale === 1 && Math.abs(dragX) > 60) {
      go(dragX < 0 ? index + 1 : index - 1);
      setDragX(0);
      return;
    }
    setDragX(0);

    if (!g.moved) {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        lastTap.current = 0;
        if (scale > 1) resetZoom();
        else setScale(DOUBLE_TAP_SCALE);
      } else {
        lastTap.current = now;
      }
    }
  };

  const photo = photos[index];

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="실내 둘러보기">
      <div className="lightbox-top">
        <span className="count">
          {index + 1} / {count}
        </span>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="lb-icon" onClick={() => zoomBy(-1)} disabled={scale === 1} aria-label="축소">
            −
          </button>
          <button className="lb-icon" onClick={() => zoomBy(1)} disabled={scale >= MAX_SCALE} aria-label="확대">
            +
          </button>
          <button className="lb-icon" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </div>
      </div>

      <div
        className="lightbox-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <button className="lb-icon lb-nav prev" onPointerDown={(e) => e.stopPropagation()} onClick={() => go(index - 1)} aria-label="이전 사진">
          ‹
        </button>
        <div
          className={`lightbox-track${dragging ? " dragging" : ""}`}
          style={{ transform: `translateX(calc(${-index * 100}% + ${dragX}px))` }}
        >
          {photos.map((p, i) => (
            <div className="lightbox-slide" key={p.src} aria-hidden={i !== index}>
              {/* eslint-disable-next-line @next/next/no-img-element -- 확대/이동을 위해 원본 이미지를 그대로 사용 */}
              <img
                src={p.src}
                alt={p.alt}
                draggable={false}
                className={`${i === index && scale > 1 ? "zoomed" : ""}${panning ? " panning" : ""}`}
                style={
                  i === index
                    ? { transform: `scale(${scale}) translate(${pan.x}px, ${pan.y}px)` }
                    : undefined
                }
              />
            </div>
          ))}
        </div>
        <button className="lb-icon lb-nav next" onPointerDown={(e) => e.stopPropagation()} onClick={() => go(index + 1)} aria-label="다음 사진">
          ›
        </button>
      </div>

      <p className="lightbox-caption">{photo?.caption}</p>
      <div className="lightbox-thumbs">
        {photos.map((p, i) => (
          <button key={p.src} aria-current={i === index} onClick={() => go(i)} aria-label={`${i + 1}번 사진 보기`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.src} alt="" style={{ width: "100%", height: "100%" }} />
          </button>
        ))}
      </div>
      <p className="lightbox-hint">좌우로 밀어서 넘기기 · 두 번 탭하거나 두 손가락으로 확대</p>
    </div>
  );
}
