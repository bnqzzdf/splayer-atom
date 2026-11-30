export type PersonalFmMode = "DEFAULT" | "FAMILIAR" | "EXPLORE" | "SCENE_RCMD" | "PUZZLE_MODE_RCMD";

export type PersonalFmSubMode =
  | "EXERCISE"
  | "FOCUS"
  | "NIGHT_EMO"
  | "SLEEP_HELP"
  | "RELAX"
  | "CHEERFUL"
  | "LYRICAL"
  | "CURE"
  | "SWEET"
  | "RHYTHM_BLUES"
  | "RAINY"
  | "GAMES"
  | "RAP"
  | "K_POP"
  | "ORIGINAL_MUSICIAL"
  | "ELECTRONIC"
  | "COMMUTE"
  | "TAKE_SHOWER"
  | "COFFEE_SHOP"
  | "ROCK"
  | "INSPIRATIONAL"
  | "CHINESE"
  | "ENGLISH"
  | "YUEYU"
  | "MANYAO"
  | "JINGDIAN"
  | "LIGHT"
  | "GUOFENG"
  | "FOLK"
  | "ACG"
  | "GUDIAN"
  | "JAZZ"
  | "JAPANESE"
  | "GLOBAL"
  | "FRANCH"
  | "BLUE"
  | "DANCE"
  | "LATIN"
  | "PUNK"
  | "COUNTRY"
  | "MUSICAL"
  | "YINGSHI";

export interface PersonalFmOptions {
  mode?: PersonalFmMode;
  submode?: PersonalFmSubMode;
  limit?: number;
}
