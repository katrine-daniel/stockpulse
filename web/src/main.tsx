import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App.tsx";
import { ToastProvider } from "./components/Toast.tsx";
import { DemoProvider } from "./state/DemoStore.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <DemoProvider>
        <App />
      </DemoProvider>
    </ToastProvider>
  </StrictMode>,
);
