import { useCallback, useEffect, useState } from 'react';
import {
  EMAIL_GMAIL_UNAVAILABLE_STORAGE_KEY,
  EMAIL_PROVIDER_CHANGE_EVENT,
  readGmailAvailablePreference,
  writeGmailAvailablePreference,
} from '../utils/emailCompose.ts';

export function useEmailClientAvailability() {
  const [gmailAvailable, setGmailAvailable] = useState<boolean>(() =>
    readGmailAvailablePreference()
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const syncPreference = () => {
      setGmailAvailable(readGmailAvailablePreference());
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === EMAIL_GMAIL_UNAVAILABLE_STORAGE_KEY) {
        syncPreference();
      }
    };
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener(EMAIL_PROVIDER_CHANGE_EVENT, syncPreference);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener(EMAIL_PROVIDER_CHANGE_EVENT, syncPreference);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const markGmailUnavailable = useCallback(() => {
    setGmailAvailable(false);
    writeGmailAvailablePreference(false);
  }, []);

  const restoreGmailDefault = useCallback(() => {
    setGmailAvailable(true);
    writeGmailAvailablePreference(true);
  }, []);

  return {
    gmailAvailable,
    isOnline,
    markGmailUnavailable,
    restoreGmailDefault,
  };
}
