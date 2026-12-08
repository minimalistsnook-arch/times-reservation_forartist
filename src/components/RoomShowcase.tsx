"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import Gallery from "./Gallery";
import { PHOTOS, PHOTO_PLACEHOLDER_TEXT, SITE } from "@/config/site";

/** 첫 화면: 대표 사진 + 요금 + 실내 둘러보기 / 예약하기, 아래에 사진 목록 */
export default function RoomShowcase({ pricePerHour }: { pricePerHour: number }) {
  const [open, setOpen] = useState<number | null>(null);
  const hero = PHOTOS[0];

  return (
    <>
      <section className="hero container">
        <div className="hero-frame">
          {hero ? (
            <Image src={hero.src} alt={hero.alt} fill priority sizes="(max-width: 1040px) 100vw, 1000px" />
          ) : (
            <div className="photo-placeholder">{PHOTO_PLACEHOLDER_TEXT}</div>
          )}
          <div className="hero-overlay">
            <div>
              <h1 className="hero-title">{SITE.name}</h1>
              <p className="hero-sub">{SITE.tagline}</p>
              <div className="price-tag">
                <span>1시간</span>
                <strong className="num">{pricePerHour.toLocaleString("ko-KR")}원</strong>
              </div>
            </div>
            <div className="hero-actions">
              <button className="btn btn-ghost" onClick={() => setOpen(0)} disabled={PHOTOS.length === 0}>
                실내 둘러보기
              </button>
              <Link href="/reserve" className="btn btn-primary">
                예약하기
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="section container" id="tour">
        <div className="section-head">
          <div>
            <p className="eyebrow">Room tour</p>
            <h2 className="section-title">실내 둘러보기</h2>
          </div>
          <span className="muted small">사진을 누르면 크게 볼 수 있어요</span>
        </div>
        <div className="thumb-grid">
          {PHOTOS.map((p, i) => (
            <button key={p.src} className="thumb" onClick={() => setOpen(i)} aria-label={`${p.caption} 크게 보기`}>
              <Image src={p.src} alt={p.alt} fill sizes="(max-width: 720px) 50vw, 25vw" />
              <span className="thumb-caption">{p.caption}</span>
            </button>
          ))}
          {PHOTOS.length === 0 &&
            [0, 1, 2, 3].map((i) => (
              <div key={i} className="thumb">
                <div className="photo-placeholder">{PHOTO_PLACEHOLDER_TEXT}</div>
              </div>
            ))}
        </div>
      </section>

      {open !== null && PHOTOS.length > 0 && <Gallery photos={PHOTOS} startIndex={open} onClose={() => setOpen(null)} />}
    </>
  );
}
