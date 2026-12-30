import { createContext, createElement, useContext, useMemo } from 'react';

/**
 * 팀(부서)별 색상
 * - 색 순서는 전체 명단(삭제자 포함)의 부서를 가나다순 정렬해서 정함 → 모든 기기에서 같은 색
 * - 검색 결과처럼 일부만 넘어온 목록으로 계산하면 색이 어긋나므로, 페이지 최상단에서 TeamProvider 로 한 번만 계산
 * soft: 연한 배경 / ink: 글자 / solid: 호출된 칸 배경 / line: 테두리
 * mid: 참가자 화면(네오 브루탈리즘) 칸 배경 — soft 보다 진해서 팀이 잘 구분돼요. 검정 글자 대비 10:1 이상 (2026-12-09)
 * - solid 위에는 흰 글자가 올라가므로 모든 solid 는 흰색 대비 4.5:1 이상
 * - 주 색상 인디고(#5055b1)와 헷갈리지 않게 블루 계열은 하늘색, 보라 계열은 퍼플로 둠
 */
export const TEAM_PALETTE = [
  { soft: '#E3F1FB', ink: '#0F5C8C', solid: '#1877B8', line: '#BCDCF2', mid: '#A7CBE4' }, // 스카이
  { soft: '#E3F5EC', ink: '#0B6E48', solid: '#10855C', line: '#BFE6D2', mid: '#A4D1C1' }, // 그린
  { soft: '#FFF3D9', ink: '#8A5200', solid: '#A26700', line: '#F6DDA5', mid: '#EFCB7E' }, // 앰버
  { soft: '#FDE8EE', ink: '#A8203F', solid: '#D0385E', line: '#F7C6D4', mid: '#EDB3C2' }, // 로즈
  { soft: '#F4ECFB', ink: '#6A2E9E', solid: '#8A44C8', line: '#E0CCF3', mid: '#D3B8EA' }, // 퍼플
  { soft: '#E0F4F7', ink: '#0A6A7C', solid: '#118093', line: '#B8E2EA', mid: '#A5CFD6' }, // 틸
  { soft: '#FFEBDD', ink: '#A6450A', solid: '#BB5517', line: '#F8CDAE', mid: '#F3BC95' }, // 오렌지
  { soft: '#EDF5DA', ink: '#4A6410', solid: '#607E15', line: '#D3E4AA', mid: '#C7DE8E' }, // 라임
  { soft: '#FBE7F6', ink: '#8E2580', solid: '#BB43A9', line: '#F0C5E8', mid: '#E5B8DE' }, // 마젠타
  { soft: '#F2F2F2', ink: '#474747', solid: '#595959', line: '#D5D5D5', mid: '#C0C0C0' }, // 그레이
];
const NO_TEAM = { soft: '#F2F2F2', ink: '#595959', solid: '#595959', line: '#D5D5D5', mid: '#D9D9D9' };

export function buildTeamColors(members) {
  const depts = [...new Set((members || []).map((m) => m.dept || ''))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ko'));
  const map = new Map(depts.map((d, i) => [d, TEAM_PALETTE[i % TEAM_PALETTE.length]]));
  return (dept) => map.get(dept || '') || NO_TEAM;
}

/** 요소에 붙일 CSS 변수 (styles.css 의 .team-* 규칙이 사용) */
export const teamVars = (c) => ({ '--t-soft': c.soft, '--t-ink': c.ink, '--t-solid': c.solid, '--t-line': c.line, '--t-mid': c.mid });

const TeamContext = createContext(() => NO_TEAM);

export function TeamProvider({ members, children }) {
  const fn = useMemo(() => buildTeamColors(members), [members]);
  return createElement(TeamContext.Provider, { value: fn }, children);
}

export const useTeamColor = () => useContext(TeamContext);
