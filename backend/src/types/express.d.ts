export interface AuthUser {
  id: string;
  _id: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'STAFF';
  permissions: { canCreateLoans: boolean };
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
export {};
