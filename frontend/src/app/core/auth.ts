import {HttpClient, HttpErrorResponse, type HttpInterceptorFn} from '@angular/common/http';
import {inject, Injectable, signal} from '@angular/core';
import {catchError, firstValueFrom, throwError} from 'rxjs';
import type {AuthResponse, User} from './models';

const TOKEN_KEY = 'kicker.token';
const USER_KEY = 'kicker.user';

/**
 * Optional account for syncing. The profile is cached so the app starts in
 * "logged in" state even when the backend is unreachable.
 */
@Injectable({providedIn: 'root'})
export class AuthStore {
  private readonly http = inject(HttpClient);
  readonly user = signal<User | null>(readCachedUser());

  token(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  }

  async login(email: string, password: string): Promise<void> {
    this.accept(
      await firstValueFrom(this.http.post<AuthResponse>('/api/auth/login', {email, password})),
    );
  }

  async register(email: string, password: string, displayName: string, invite = ''): Promise<void> {
    this.accept(
      await firstValueFrom(
        this.http.post<AuthResponse>('/api/auth/register', {email, password, displayName, invite}),
      ),
    );
  }

  /** Makes every token of the account invalid, e.g. after a phone got lost; this device too. */
  async logoutEverywhere(): Promise<void> {
    await firstValueFrom(this.http.post<void>('/api/auth/logout-everywhere', null));
    this.logout();
  }

  /** Drops the credentials only; the data on this device stays untouched. */
  logout(): void {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    this.user.set(null);
  }

  private accept(response: AuthResponse): void {
    localStorage.setItem(TOKEN_KEY, response.token);
    localStorage.setItem(USER_KEY, JSON.stringify(response.user));
    this.user.set(response.user);
  }
}

export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(AuthStore);
  const token = auth.token();
  const authorized =
    token && request.url.startsWith('/api/')
    ? request.clone({setHeaders: {Authorization: `Bearer ${token}`}})
    : request;
  return next(authorized).pipe(
    catchError((error: unknown) => {
      // Expired or revoked token: fall back to local mode, the user can log in again.
      if (error instanceof HttpErrorResponse && error.status === 401 && token) {
        auth.logout();
      }
      return throwError(() => error);
    }),
  );
};

/** Message from a Spring ProblemDetail response, or a generic fallback. */
export function errorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (isUnreachable(error)) {
      return 'Server nicht erreichbar';
    }
    if (error.status === 429) {
      const seconds = Number(error.headers.get('Retry-After'));
      const minutes = Math.max(1, Math.ceil(seconds / 60));
      return seconds > 0
             ? `Zu viele Versuche – bitte in ${minutes} Minute${minutes === 1 ? '' : 'n'} noch einmal.`
             : 'Zu viele Versuche – bitte später noch einmal.';
    }
    const problem = error.error as { detail?: string; title?: string; message?: string } | null;
    return problem?.detail ?? problem?.message ?? problem?.title ?? `Fehler ${error.status}`;
  }
  return error instanceof Error ? error.message : 'Unbekannter Fehler';
}

/** No response, or the dev proxy reporting that the backend is down. */
export function isUnreachable(error: HttpErrorResponse): boolean {
  return error.status === 0 || (error.status >= 502 && error.status <= 504);
}

function readCachedUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw && localStorage.getItem(TOKEN_KEY) ? (JSON.parse(raw) as User) : null;
  }
  catch {
    return null;
  }
}
