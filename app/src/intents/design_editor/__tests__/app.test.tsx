import { render } from "@testing-library/react";
import { TestAppUiProvider } from "@canva/app-ui-kit";
import { App } from "../app";

describe("panel canva-lokal", () => {
  it("menampilkan versi jembatan", () => {
    (window as unknown as { __canvaLokal: unknown }).__canvaLokal = { versi: "uji", log: () => [], dengarkan: () => () => undefined };
    const r = render(
      <TestAppUiProvider>
        <App />
      </TestAppUiProvider>,
    );
    expect(r.getByText(/Jembatan aktif/)).toBeTruthy();
  });
});
