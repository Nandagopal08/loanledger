import { todayInTz } from '../engine';
import { env } from '../config/env';

export function today(): string {
  return todayInTz(env.businessTimeZone);
}

export function businessDateOf(d: Date): string {
  return todayInTz(env.businessTimeZone, d);
}
