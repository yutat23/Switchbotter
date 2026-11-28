import type ja from "./ja";

export type MessageKey = keyof typeof ja;

/** 各言語の辞書。日本語の辞書と同じキーをすべて持つ必要がある */
export type Dict = Record<MessageKey, string>;
