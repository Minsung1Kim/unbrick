'use client';

import { createContext, useContext, useState } from 'react';
import type { UserGuardrailSettings } from '@/lib/types/domain';

interface GuardrailsContextValue {
  settings: UserGuardrailSettings;
  savedSettings: UserGuardrailSettings;
  setLiveSettings: (next: UserGuardrailSettings) => void;
  commitSavedSettings: (next: UserGuardrailSettings) => void;
}

const GuardrailsContext = createContext<GuardrailsContextValue | null>(null);

export function GuardrailsProvider({
  initialSettings,
  children,
}: {
  initialSettings: UserGuardrailSettings;
  children: React.ReactNode;
}) {
  const [savedSettings, setSavedSettings] =
    useState<UserGuardrailSettings>(initialSettings);
  const [settings, setSettings] =
    useState<UserGuardrailSettings>(initialSettings);

  function commitSavedSettings(next: UserGuardrailSettings) {
    setSavedSettings(next);
    setSettings(next);
  }

  return (
    <GuardrailsContext.Provider
      value={{
        settings,
        savedSettings,
        setLiveSettings: setSettings,
        commitSavedSettings,
      }}
    >
      {children}
    </GuardrailsContext.Provider>
  );
}

export function useGuardrailsContext(): GuardrailsContextValue | null {
  return useContext(GuardrailsContext);
}
