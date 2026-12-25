import { readFileSync } from 'node:fs';

/** 銀座の街の形のデータ（圧縮されたまま） */
export const ginzaBytes = new Uint8Array(readFileSync(new URL('../src/assets/ginza/ginza.bin', import.meta.url)));
