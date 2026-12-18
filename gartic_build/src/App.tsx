import { useEffect, useState } from "react";
import Overlay from "./components/Overlay";
import Panel from "./Panel";

/** Одно приложение — два окна: «#overlay» — прозрачный слой поверх экрана, иначе — панель управления. */
export default function App() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash === "#overlay" ? <Overlay /> : <Panel />;
}
