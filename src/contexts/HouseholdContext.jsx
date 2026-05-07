// ============================================================
// HouseholdContext
// Single source of truth for auth state and resolved dataUid.
//
// dataUid = owner's uid for all budget data paths.
//   - For household owner:  dataUid === user.uid
//   - For linked member:    dataUid === owner's uid
//
// All pages and components must read dataUid from this context
// rather than using user.uid directly for budget data operations.
// ============================================================

import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../firebase.js';
import { getDataUid } from '../utils/firestore.js';

const HouseholdContext = createContext({
  user:     null,
  dataUid:  null,
  isOwner:  true,
  loading:  true,
  reload:   () => {},
});

export function HouseholdProvider({ children }) {
  const [state, setState] = useState({
    user:    undefined, // undefined = auth not yet resolved
    dataUid: null,
    isOwner: true,
    loading: true,
  });

  // Keep a ref to the current user so reload() doesn't capture a stale closure
  const userRef = useRef(null);

  const resolveAndSet = useCallback(async (firebaseUser) => {
    if (!firebaseUser) {
      userRef.current = null;
      setState({ user: null, dataUid: null, isOwner: true, loading: false });
      return;
    }

    userRef.current = firebaseUser;

    try {
      const dataUid = await getDataUid(firebaseUser);
      setState({
        user:    firebaseUser,
        dataUid,
        isOwner: dataUid === firebaseUser.uid,
        loading: false,
      });
    } catch (err) {
      console.error('HouseholdContext: failed to resolve dataUid', err);
      // Fall back to user's own uid so the app doesn't hang
      setState({
        user:    firebaseUser,
        dataUid: firebaseUser.uid,
        isOwner: true,
        loading: false,
      });
    }
  }, []);

  // Re-resolve dataUid (e.g. after Setup completes and writes householdOwnerId)
  const reload = useCallback(() => {
    if (userRef.current) {
      setState(prev => ({ ...prev, loading: true }));
      resolveAndSet(userRef.current);
    }
  }, [resolveAndSet]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, resolveAndSet);
    return unsubscribe;
  }, [resolveAndSet]);

  return (
    <HouseholdContext.Provider value={{ ...state, reload }}>
      {children}
    </HouseholdContext.Provider>
  );
}

export function useHousehold() {
  return useContext(HouseholdContext);
}
