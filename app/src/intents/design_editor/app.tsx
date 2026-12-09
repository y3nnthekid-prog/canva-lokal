/* eslint-disable formatjs/no-literal-string-in-jsx */
// Panel status jembatan canva-lokal. Semua kerja dilakukan lewat window.__canvaLokal (src/bridge.ts)
// yang dipanggil server MCP lokal; panel ini hanya menunjukkan bahwa jembatan hidup.
import { Rows, Text, Title, Badge } from "@canva/app-ui-kit";
import { useEffect, useState } from "react";
import * as styles from "styles/components.css";

type Catatan = { t: number; ringkas: string; ok: boolean };
type Jembatan = { versi: string; log: () => Catatan[]; dengarkan: (f: () => void) => () => void };

export const App = () => {
  const j = window.__canvaLokal as unknown as Jembatan;
  const [log, setLog] = useState<Catatan[]>(() => j.log());
  useEffect(() => j.dengarkan(() => setLog([...j.log()])), [j]);
  return (
    <div className={styles.scrollContainer}>
      <Rows spacing="2u">
        <Title size="small">canva-lokal</Title>
        <Badge tone="positive" text={`Jembatan aktif · v${j.versi}`} />
        <Text size="small">
          Biarkan panel ini terbuka. Claude mengedit desain lewat jembatan ini; tidak ada data yang dikirim ke luar komputer.
        </Text>
        <Title size="xsmall">Operasi terakhir</Title>
        {log.length === 0 ? (
          <Text size="small" tone="tertiary">Belum ada.</Text>
        ) : (
          log.slice(0, 12).map((c) => (
            <Text key={c.t + c.ringkas} size="small" tone={c.ok ? "secondary" : "critical"}>
              {new Date(c.t).toLocaleTimeString()} {c.ok ? "✓" : "✗"} {c.ringkas}
            </Text>
          ))
        )}
      </Rows>
    </div>
  );
};
