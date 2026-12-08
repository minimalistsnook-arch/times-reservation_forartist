// ─────────────────────────────────────────────────────────────
// 사이트 기본 정보와 사진 목록
// ─────────────────────────────────────────────────────────────
// 사진 교체 방법:
//   1) public/photos/ 폴더에 사진 파일을 넣는다. (jpg/png/webp, 가로 2000px 정도 권장)
//   2) 아래 PHOTOS 배열의 src 를 파일 이름에 맞게 고친다.
//   3) 첫 번째 사진이 첫 화면 대표 사진으로 쓰인다. 순서대로 실내 둘러보기 갤러리에 나온다.
// 사진을 더 넣으려면 배열에 항목을 추가하고, 빼려면 지우면 된다.

export const SITE = {
  name: "아티스트 연습실",
  tagline: "방음 패널로 마감된 개인·소규모 연습실",
  description: "1시간 단위로 예약하는 조용한 연습실. 보컬, 악기, 소규모 합주 연습에 맞춘 방음 공간입니다.",
};

export type Photo = { src: string; alt: string; caption: string };

export const PHOTOS: Photo[] = [
  { src: "/photos/room-3.jpg", alt: "창과 회색 방음문이 보이는 연습실 전경", caption: "입구에서 본 전경" },
  { src: "/photos/room-4.jpg", alt: "천장 조명이 켜진 연습실 안쪽", caption: "안쪽 전경" },
  { src: "/photos/room-1.jpg", alt: "방음 패널로 마감된 연습실 정면 벽", caption: "방음 패널 벽면" },
  { src: "/photos/room-2.jpg", alt: "블라인드 창과 회색 방음문이 있는 벽", caption: "창과 출입문" },
];

/** 사진이 없을 때 대신 보여줄 자리 표시 */
export const PHOTO_PLACEHOLDER_TEXT = "사진 준비 중";
