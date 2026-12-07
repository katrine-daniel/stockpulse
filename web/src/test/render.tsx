// Renders the app (or one component) inside the same providers as main.tsx.
import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../App.tsx";
import { ToastProvider } from "../components/Toast.tsx";
import { DemoProvider } from "../state/DemoStore.tsx";

export function renderWithProviders(ui: ReactNode) {
  const user = userEvent.setup();
  const result = render(
    <ToastProvider>
      <DemoProvider>{ui}</DemoProvider>
    </ToastProvider>,
  );
  return { user, ...result };
}

/** The whole app at a hash route, e.g. "#/retailer". */
export function renderApp(route = "#/") {
  window.location.hash = route;
  return renderWithProviders(<App />);
}
