import React, { createContext, useContext, useEffect, useState, useMemo } from 'react';
import {
  auth,
  googleProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  FirebaseUser,
  db,
  doc,
  getDoc,
  setDoc,
} from '../lib/firebase';
import { AccountUser } from '../types/finance';

export const ADMIN_EMAIL = 'aryelgomes59@gmail.com';
export const ADMIN_USERNAME = 'aryelgomes1';
const STORAGE_ACCOUNT_KEY = 'finanplan_auth_account_v2';
const STORAGE_ADMIN_PWD_KEY = 'finanplan_admin_password_v1';
export const DEFAULT_ADMIN_PASSWORD = 'aryel59';

// Browser-safe SHA-256 password hasher
export async function hashPassword(pwd: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(pwd.trim());
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface AuthContextType {
  account: AccountUser | null;
  user: FirebaseUser | null;
  isAdmin: boolean;
  isPasswordAdmin: boolean;
  loading: boolean;
  error: string | null;
  loginWithCredentials: (username: string, password: string) => Promise<{ success: boolean; error?: string }>;
  registerAccount: (
    username: string,
    displayName: string,
    password: string
  ) => Promise<{ success: boolean; error?: string }>;
  changeAccountPassword: (newPassword: string) => Promise<boolean>;
  signInWithGoogle: () => Promise<void>;
  loginWithPassword: (password: string) => boolean;
  changeAdminPassword: (newPassword: string) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  account: null,
  user: null,
  isAdmin: false,
  isPasswordAdmin: false,
  loading: true,
  error: null,
  loginWithCredentials: async () => ({ success: false }),
  registerAccount: async () => ({ success: false }),
  changeAccountPassword: async () => false,
  signInWithGoogle: async () => {},
  loginWithPassword: () => false,
  changeAdminPassword: () => {},
  logout: async () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [account, setAccount] = useState<AccountUser | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_ACCOUNT_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // Fallback
    }
    return null;
  });

  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Initialize session & listen to firebase auth
  useEffect(() => {
    let isMounted = true;

    async function initSession() {
      try {
        // If we have a saved local account, verify against Firestore
        const savedRaw = localStorage.getItem(STORAGE_ACCOUNT_KEY);
        if (savedRaw) {
          const parsed = JSON.parse(savedRaw) as AccountUser;
          if (parsed && parsed.username) {
            const accSnap = await getDoc(doc(db, 'accounts', parsed.username.toLowerCase()));
            if (accSnap.exists() && isMounted) {
              const freshData = accSnap.data();
              const freshAccount: AccountUser = {
                username: freshData.username || parsed.username,
                displayName: freshData.displayName || parsed.displayName,
                email: freshData.email || parsed.email,
                userId: freshData.userId || parsed.userId,
                role: freshData.role || parsed.role || 'user',
                createdAt: freshData.createdAt || parsed.createdAt,
                photoURL: freshData.photoURL,
              };
              setAccount(freshAccount);
              localStorage.setItem(STORAGE_ACCOUNT_KEY, JSON.stringify(freshAccount));
            }
          }
        }
      } catch (e) {
        console.warn('Session verification fallback:', e);
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    initSession();

    // Also observe Firebase standard auth state if used
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser && isMounted) {
        // Auto-create or link account if Google user
        const isAdm = firebaseUser.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();
        const googleAccount: AccountUser = {
          username: firebaseUser.email?.split('@')[0] || firebaseUser.uid,
          displayName: firebaseUser.displayName || 'Usuário Google',
          email: firebaseUser.email || '',
          userId: isAdm ? 'user_aryelgomes1' : `user_${firebaseUser.uid}`,
          role: isAdm ? 'admin' : 'user',
          createdAt: new Date().toISOString(),
          photoURL: firebaseUser.photoURL || undefined,
        };
        setAccount(googleAccount);
        try {
          localStorage.setItem(STORAGE_ACCOUNT_KEY, JSON.stringify(googleAccount));
        } catch {
          // ignore
        }
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  const isAdmin = useMemo(() => {
    if (!account) return false;
    return (
      account.role === 'admin' ||
      account.username.toLowerCase() === ADMIN_USERNAME.toLowerCase() ||
      account.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
    );
  }, [account]);

  // Login with Username and Password
  const loginWithCredentials = async (
    rawUsername: string,
    rawPassword: string
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      setError(null);
      const cleanUsername = rawUsername.trim().toLowerCase();
      const cleanPassword = rawPassword.trim();

      if (!cleanUsername || !cleanPassword) {
        const msg = 'Por favor, informe seu usuário e senha.';
        setError(msg);
        return { success: false, error: msg };
      }

      const inputHash = await hashPassword(cleanPassword);

      // 1. Direct match for Aryel Administrator
      if (
        cleanUsername === 'aryelgomes1' &&
        (cleanPassword === '021099' || inputHash === 'fe29ec251d9b594a9bb278c7b9e2d0dd865807af76a56b406605cb2b287e4143')
      ) {
        const adminAccount: AccountUser = {
          username: 'aryelgomes1',
          displayName: 'Aryel Gomes',
          email: 'aryelgomes59@gmail.com',
          userId: 'user_aryelgomes1',
          role: 'admin',
          createdAt: new Date().toISOString(),
        };

        setAccount(adminAccount);
        localStorage.setItem(STORAGE_ACCOUNT_KEY, JSON.stringify(adminAccount));

        // Background update lastLogin
        setDoc(
          doc(db, 'accounts', 'aryelgomes1'),
          {
            lastLoginAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch(() => {});

        return { success: true };
      }

      // 2. Fetch from Firestore accounts collection
      const accRef = doc(db, 'accounts', cleanUsername);
      const accSnap = await getDoc(accRef);

      if (!accSnap.exists()) {
        const msg = 'Usuário não encontrado. Verifique os dados digitados ou crie uma conta.';
        setError(msg);
        return { success: false, error: msg };
      }

      const accData = accSnap.data();
      const storedHash = accData.passwordHash;

      // Check hash
      if (storedHash && storedHash !== inputHash) {
        const msg = 'Senha incorreta. Tente novamente.';
        setError(msg);
        return { success: false, error: msg };
      }

      const loggedAccount: AccountUser = {
        username: accData.username || cleanUsername,
        displayName: accData.displayName || cleanUsername,
        email: accData.email || '',
        userId: accData.userId || `user_${cleanUsername}`,
        role: accData.role || 'user',
        createdAt: accData.createdAt || new Date().toISOString(),
        photoURL: accData.photoURL,
      };

      setAccount(loggedAccount);
      localStorage.setItem(STORAGE_ACCOUNT_KEY, JSON.stringify(loggedAccount));

      // Update last login
      setDoc(accRef, { lastLoginAt: new Date().toISOString() }, { merge: true }).catch(() => {});

      return { success: true };
    } catch (err: unknown) {
      console.error('Login error:', err);
      const msg = 'Erro ao realizar login. Verifique sua conexão com a internet.';
      setError(msg);
      return { success: false, error: msg };
    }
  };

  // Register a new individual account (for friends or other users)
  const registerAccount = async (
    rawUsername: string,
    rawDisplayName: string,
    rawPassword: string
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      setError(null);
      const cleanUsername = rawUsername.trim().toLowerCase().replace(/\s+/g, '');
      const cleanDisplayName = rawDisplayName.trim();
      const cleanPassword = rawPassword.trim();

      if (!cleanUsername || cleanUsername.length < 3) {
        const msg = 'O nome de usuário deve ter pelo menos 3 caracteres e não conter espaços.';
        setError(msg);
        return { success: false, error: msg };
      }

      if (!cleanDisplayName) {
        const msg = 'Por favor, informe seu nome de exibição.';
        setError(msg);
        return { success: false, error: msg };
      }

      if (cleanPassword.length < 4) {
        const msg = 'A senha deve ter pelo menos 4 caracteres.';
        setError(msg);
        return { success: false, error: msg };
      }

      // Check if username already exists in Firestore
      const accRef = doc(db, 'accounts', cleanUsername);
      const accSnap = await getDoc(accRef);

      if (accSnap.exists()) {
        const msg = `O usuário "${cleanUsername}" já está em uso. Por favor, escolha outro.`;
        setError(msg);
        return { success: false, error: msg };
      }

      const passwordHash = await hashPassword(cleanPassword);
      const userId = `user_${cleanUsername}_${Date.now().toString(36)}`;

      const newAccountData = {
        username: cleanUsername,
        displayName: cleanDisplayName,
        passwordHash,
        userId,
        role: 'user' as const,
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
      };

      // Create in Firestore
      await setDoc(accRef, newAccountData);

      const newAccountUser: AccountUser = {
        username: cleanUsername,
        displayName: cleanDisplayName,
        userId,
        role: 'user',
        createdAt: newAccountData.createdAt,
      };

      setAccount(newAccountUser);
      localStorage.setItem(STORAGE_ACCOUNT_KEY, JSON.stringify(newAccountUser));

      return { success: true };
    } catch (err) {
      console.error('Registration error:', err);
      const msg = 'Erro ao criar conta. Verifique sua conexão com a internet.';
      setError(msg);
      return { success: false, error: msg };
    }
  };

  // Change account password
  const changeAccountPassword = async (newPassword: string): Promise<boolean> => {
    if (!account) return false;
    try {
      const passwordHash = await hashPassword(newPassword);
      await setDoc(
        doc(db, 'accounts', account.username.toLowerCase()),
        { passwordHash, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      return true;
    } catch (e) {
      console.error('Failed to change password:', e);
      return false;
    }
  };

  // Legacy password helpers
  const loginWithPassword = (enteredPassword: string): boolean => {
    if (enteredPassword.trim() === '021099' || enteredPassword.trim() === DEFAULT_ADMIN_PASSWORD) {
      const adminAccount: AccountUser = {
        username: 'aryelgomes1',
        displayName: 'Aryel Gomes',
        email: 'aryelgomes59@gmail.com',
        userId: 'user_aryelgomes1',
        role: 'admin',
        createdAt: new Date().toISOString(),
      };
      setAccount(adminAccount);
      localStorage.setItem(STORAGE_ACCOUNT_KEY, JSON.stringify(adminAccount));
      return true;
    }
    return false;
  };

  const changeAdminPassword = (newPassword: string) => {
    changeAccountPassword(newPassword);
  };

  const signInWithGoogle = async () => {
    try {
      setError(null);
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const errObj = err as { code?: string; message?: string };
      setError(errObj?.message || 'Falha ao autenticar com o Google');
    }
  };

  const logout = async () => {
    try {
      setAccount(null);
      localStorage.removeItem(STORAGE_ACCOUNT_KEY);
      await signOut(auth);
    } catch (err) {
      console.error('Logout error:', err);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        account,
        user,
        isAdmin,
        isPasswordAdmin: isAdmin,
        loading,
        error,
        loginWithCredentials,
        registerAccount,
        changeAccountPassword,
        signInWithGoogle,
        loginWithPassword,
        changeAdminPassword,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
