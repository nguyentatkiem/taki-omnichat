import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

type SpatialModeValue = { spatial: boolean; setSpatial: (value: boolean) => void };
const SpatialModeContext = createContext<SpatialModeValue>({ spatial: true, setSpatial: () => {} });

export function SpatialModeProvider({ children }: { children: ReactNode }) {
  const [spatial, setSpatial] = useState(() => {
    try { return localStorage.getItem("ui.spatial") !== "off"; } catch { return true; }
  });

  useEffect(() => {
    try { localStorage.setItem("ui.spatial", spatial ? "on" : "off"); } catch { /* storage unavailable */ }
  }, [spatial]);

  return <SpatialModeContext.Provider value={{ spatial, setSpatial }}>{children}</SpatialModeContext.Provider>;
}

export const useSpatialMode = () => useContext(SpatialModeContext);
