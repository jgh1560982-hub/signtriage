// Synthetic demo data for the Ieum (이음) shift handover board.
//
// Every resident, staff member, phone number and note in this file is fictional and
// clearly marked as demo data on the page. No real care record is stored here. On a
// real deployment the records would live on the facility's own system; this static
// demo keeps them in the visitor's browser only.

export const FACILITY = {
  id: "hanbit-demo",
  name: "한빛공동생활가정",
  tagline: "성인 발달장애인 6명이 함께 생활하는 소규모 공동생활가정 (합성 데이터 데모)",
  notice: "이 사이트의 입주민·직원·기록은 모두 가상의 합성 데이터입니다. 실제 개인정보가 아닙니다.",
};

export const RESIDENTS = [
  {
    residentId: "R-01",
    name: "이준호",
    age: 31,
    room: "201호",
    summary: "항경련제 복용 · 오전 손 떨림 관찰 중 · 저녁 산책을 좋아함",
  },
  {
    residentId: "R-02",
    name: "박서연",
    age: 28,
    room: "202호",
    summary: "땅콩 알레르기 · 직업재활 주 2회(화·목) · 간식 원재료 확인 필요",
  },
  {
    residentId: "R-03",
    name: "최도윤",
    age: 35,
    room: "203호",
    summary: "당뇨 식이 · 인슐린 냉장 보관 · 격주 토요일 내과 정기진료",
  },
  {
    residentId: "R-04",
    name: "정하은",
    age: 26,
    room: "204호",
    summary: "입소 2주차 · 환경 적응 지원 중 · 오후 프로그램 참여 격려",
  },
  {
    residentId: "R-05",
    name: "강민재",
    age: 40,
    room: "205호",
    summary: "어머니 정기 면회(토요일) · 월 1회 가정 귀가",
  },
  {
    residentId: "R-06",
    name: "윤채원",
    age: 33,
    room: "206호",
    summary: "최근 수면 문제 · 야간 점검 2시간마다 기록",
  },
];

export const CATEGORIES = [
  { id: "health", label: "건강" },
  { id: "medication", label: "복약" },
  { id: "meal", label: "식사·영양" },
  { id: "mood", label: "정서·행동" },
  { id: "activity", label: "활동·프로그램" },
  { id: "appointment", label: "일정·동행" },
  { id: "safety", label: "안전·환경" },
  { id: "family", label: "가족·면회" },
];

export const PRIORITIES = [
  { id: "urgent", label: "긴급 · 지금 바로", column: "urgent" },
  { id: "follow_up", label: "이어서 할 일", column: "follow_up" },
  { id: "info", label: "전달 사항", column: "info" },
];

export const STATUSES = [
  { id: "open", label: "진행 중" },
  { id: "done", label: "완료" },
];

// Today's shift. The date is filled in when the page starts (see BoardData.today()).
export const SHIFT = {
  name: "주간 근무",
  code: "DAY",
  hours: "08:00–16:00",
  onDuty: ["김도담 (사회복지사)", "이해솔 (생활지원사)"],
  nextShift: {
    name: "야간 근무",
    code: "NIGHT",
    hours: "16:00–24:00",
    onDuty: ["박온유 (생활지원사)"],
  },
};

// Start time of each demo note, minutes after midnight. Kept as data so the page can
// show a clock time and tests stay deterministic.
export const SEED_ITEMS = [
  {
    itemId: "HO-101",
    residentId: "R-03",
    category: "medication",
    priority: "urgent",
    status: "open",
    text: "저녁 식전 인슐린 4단위 투여를 꼭 확인해 주세요. 냉장고 2번 칸 보관분입니다.",
    author: "김도담",
    time: "08:20",
  },
  {
    itemId: "HO-102",
    residentId: "R-01",
    category: "health",
    priority: "urgent",
    status: "open",
    text: "오전에 손 떨림이 10분가량 이어졌습니다. 15:00에 재관찰하고 경과를 남겨 주세요. 악화되면 간호 담당자에게 연락.",
    author: "김도담",
    time: "08:40",
  },
  {
    itemId: "HO-103",
    residentId: "R-04",
    category: "mood",
    priority: "follow_up",
    status: "open",
    text: "입소 2주차입니다. 오후 프로그램 참여를 거부하면 무리하지 말고 1:1 대화로 분위기를 전환해 주세요.",
    author: "이해솔",
    time: "09:10",
  },
  {
    itemId: "HO-104",
    residentId: "R-02",
    category: "meal",
    priority: "follow_up",
    status: "open",
    text: "땅콩 알레르기가 있습니다. 간식 구입 시 원재료를 꼭 확인하고, 내일 간식은 과일로 준비해 주세요.",
    author: "이해솔",
    time: "09:25",
  },
  {
    itemId: "HO-105",
    residentId: "R-05",
    category: "family",
    priority: "follow_up",
    status: "open",
    text: "토요일 11:00 어머니 면회 예정입니다. 면회실 예약과 귀가 동의서 확인이 필요합니다.",
    author: "김도담",
    time: "09:40",
  },
  {
    itemId: "HO-106",
    residentId: "R-06",
    category: "health",
    priority: "follow_up",
    status: "open",
    text: "최근 밤중에 두 번 깨는 일이 있었습니다. 22:00 이후 조명을 낮추고 야간 점검표를 2시간마다 기록해 주세요.",
    author: "박온유",
    time: "10:05",
  },
  {
    itemId: "HO-107",
    residentId: "R-03",
    category: "appointment",
    priority: "follow_up",
    status: "open",
    text: "12/26(토) 10:30 내과 정기진료가 있습니다. 동행자가 아직 정해지지 않아 차량 예약이 필요합니다.",
    author: "김도담",
    time: "10:30",
  },
  {
    itemId: "HO-108",
    residentId: "R-02",
    category: "activity",
    priority: "info",
    status: "open",
    text: "직업재활 작업장에 14:00 출발합니다. 작업복과 물통 챙긴 것 확인했습니다.",
    author: "이해솔",
    time: "11:00",
  },
  {
    itemId: "HO-109",
    residentId: "R-01",
    category: "safety",
    priority: "info",
    status: "open",
    text: "현관 자동문 센서 점검을 마쳤습니다. 이상 없습니다.",
    author: "김도담",
    time: "11:20",
  },
  {
    itemId: "HO-110",
    residentId: "R-06",
    category: "meal",
    priority: "info",
    status: "done",
    text: "아침 식사량이 절반이라 좋아하는 죽으로 바꿔 드렸습니다.",
    author: "김도담",
    time: "08:05",
    doneBy: "김도담",
    doneAt: "08:50",
  },
];

// The facility's public guide. The same facts appear on the page itself, so other
// agent sites may read them through this site's action bridge (see bridge/bridge-actions.js).
export const FACILITY_GUIDE = {
  name: "한빛공동생활가정 (합성 데이터 데모)",
  about: "성인 발달장애인 6명이 함께 생활하는 소규모 공동생활가정(정원 6명)입니다. 자립생활 훈련과 건강·복약 지원, 가족 지원, 권익 옹호를 함께 제공합니다.",
  visiting: "면회는 화요일~일요일 10:00~17:00 (월요일 휴무)이며, 방문 전 전화 예약이 필요합니다.",
  hours: "생활 지원 24시간(주간·야간 교대) · 상담 전화 09:00~18:00",
  contact: "대표 전화 02-0000-0000 (데모 번호) · 이메일 hello@example.invalid (데모 주소)",
  emergency: "응급 상황은 119에 먼저 연락하고, 시설 야간 당직 02-0000-0001 (데모 번호)에 알립니다.",
  programs: [
    "자립생활 훈련: 요리, 세탁, 정리, 대중교통 이용 연습",
    "건강·복약 지원: 복약 확인, 병원 동행, 건강 수첩 기록",
    "지역사회 적응: 직업재활 작업장(주 2회), 지역 탐방, 문화 활동",
    "가족 지원: 정기 면회, 가족 상담, 귀가 일정 조율",
    "권익 옹호: 자기결정 지원, 입주민 회의(월 1회)",
  ],
  intakeChecklist: [
    "복지카드 사본",
    "신분증 사본(입주민·보호자)",
    "최근 3개월 이내 건강검진 결과 또는 진단서",
    "복약 중인 약의 처방전과 복약 안내문",
    "서비스 이용계획서(급여 결정 통지서)",
    "개인정보 수집·이용 동의서",
  ],
  handoverPrinciples: [
    "교대 3분 전, 긴급 → 이어서 할 일 → 전달 사항 순으로 확인합니다.",
    "긴급 항목은 시간·대상·해야 할 행동을 한 문장으로 적습니다.",
    "의료 판단이나 복약 변경은 기록하지 않고, 담당 간호 인력에게 연락합니다.",
    "근무 마감 시 인수인계를 확정하면 이 보드는 잠기고, 다음 근무자에게 이월됩니다.",
  ],
};

/**
 * Helpers shared by the page, the site actions and the tests.
 */
export class BoardData {
  /**
   * Return the resident with this id, or null.
   *
   * :param residentId: The resident id, such as "R-01".
   * :return: The resident, or null.
   */
  static resident(residentId) {
    return RESIDENTS.find((r) => r.residentId === residentId) || null;
  }

  /**
   * Return the readable Korean label of a category.
   *
   * :param categoryId: The category id.
   * :return: The label, or the id itself when unknown.
   */
  static categoryLabel(categoryId) {
    const found = CATEGORIES.find((c) => c.id === categoryId);
    return found ? found.label : categoryId;
  }

  /**
   * Return the readable Korean label of a priority.
   *
   * :param priorityId: The priority id.
   * :return: The label, or the id itself when unknown.
   */
  static priorityLabel(priorityId) {
    const found = PRIORITIES.find((p) => p.id === priorityId);
    return found ? found.label : priorityId;
  }

  /**
   * List the ids of one of the site's lists, for an action's enum.
   *
   * :param list: RESIDENTS, CATEGORIES, PRIORITIES or STATUSES.
   * :return: The ids.
   */
  static ids(list) {
    const ids = [];
    for (const entry of list) {
      ids.push(entry.residentId || entry.id);
    }
    return ids;
  }

  /**
   * Give today's date as the board shows it.
   *
   * :param now: The current time, defaulting to new Date().
   * :return: {date: "YYYY-MM-DD", label: "12월 24일 목요일", compact: "20261224"}.
   */
  static today(now = new Date()) {
    const weekdays = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const day = now.getDate();
    const pad = (n) => String(n).padStart(2, "0");
    return {
      date: `${year}-${pad(month)}-${pad(day)}`,
      label: `${month}월 ${day}일 ${weekdays[now.getDay()]}`,
      compact: `${year}${pad(month)}${pad(day)}`,
    };
  }

  /**
   * Give the current clock time as HH:MM.
   *
   * :param now: The current time, defaulting to new Date().
   * :return: The time, such as "15:40".
   */
  static clock(now = new Date()) {
    return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  }
}
