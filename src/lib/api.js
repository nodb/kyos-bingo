import { supabase } from './supabase';

const MESSAGES = {
  ROOM_NOT_FOUND: '방을 찾을 수 없어요. 방 코드를 확인해 주세요.',
  PIN_TOO_SHORT: '사회자 PIN은 4자리 이상이어야 해요.',
  BAD_MEMBERS: '명단 형식이 올바르지 않아요.',
  TOO_FEW_MEMBERS: '명단 인원이 너무 적어요. (판 칸 수만큼 필요)',
  TOO_MANY_MEMBERS: '명단은 1000명까지 등록할 수 있어요.',
  WRONG_PIN: 'PIN이 맞지 않아요.',
  PIN_LOCKED: 'PIN을 여러 번 틀렸어요. 1분 뒤에 다시 시도해 주세요.',
  NOT_HOST: '사회자 권한이 없어요. 다시 로그인해 주세요.',
  MEMBER_NOT_FOUND: '명단에 없는 사람이에요.',
  ALREADY_CLAIMED: '이미 다른 기기에서 접속한 이름이에요.',
  INVALID_TOKEN: '접속이 끊겼어요. 이름을 다시 선택해 주세요.',
  ROUND_LOCKED: '게임이 이미 시작되어 판을 바꿀 수 없어요.',
  BAD_BOARD_SIZE: '판 크기가 맞지 않아요. 새로고침해 주세요.',
  DUPLICATE_NAME: '같은 이름을 두 번 넣을 수 없어요.',
  BOARD_INCOMPLETE: '모든 칸을 채워야 완료할 수 있어요.',
  ROUND_NOT_PLAYING: '진행 중인 판이 아니에요.',
  ALREADY_CALLED: '이미 호출한 이름이에요.',
  NO_WINNER_YET: '1등이 나온 뒤에 종료할 수 있어요.',
  ROSTER_LOCKED: '명단은 판 작성 중(게임 시작 전)에만 바꿀 수 있어요.',
  NAME_REQUIRED: '이름을 입력해 주세요.',
  DUPLICATE_MEMBER: '부서·이름·직급이 모두 같은 사람이 이미 명단에 있어요.',
  ROUND_NOT_ENDED: '현재 판이 끝나야 다음 판을 시작할 수 있어요.',
  COUNTDOWN: '카운트다운이 끝나면 시작해요.',
  NOT_CALLED: '아직 불리지 않은 이름이에요.',
  NOT_ON_BOARD: '내 판에 없는 이름이에요.',
  NO_BOARD: '이번 판에는 내 판이 없어요.',
  NOTHING_TO_ANNOUNCE: '발표할 등수가 없어요.',
  BAD_STAGE_CMD: '알 수 없는 큰 화면 명령이에요.',
};

export class AppError extends Error {
  constructor(code, data) {
    super(MESSAGES[code] || code);
    this.code = code;
    this.data = data;
  }
}

export async function rpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    const code = Object.keys(MESSAGES).find((k) => (error.message || '').includes(k));
    throw new AppError(code || 'NETWORK', { raw: error.message });
  }
  if (data && data.error) throw new AppError(data.error, data);
  return data;
}

export function errorMessage(e) {
  if (e instanceof AppError) {
    if (e.code === 'NETWORK') return '연결이 불안정해요. 잠시 후 다시 시도해 주세요.';
    return e.message;
  }
  return '알 수 없는 오류가 발생했어요.';
}
