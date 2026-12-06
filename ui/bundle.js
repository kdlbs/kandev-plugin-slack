// Shows Slack connection status and diagnostics above the host's settings form.

const PLUGIN_ID = "kandev-plugin-slack";
const UNCONFIGURED_HINT = "Add your Slack app tokens and pick a triage agent in Settings > Plugins.";

function makeStatusCard(host) {
  const { React, jsx: h, ui } = host;
  const { Card, CardHeader, CardTitle, CardContent, Badge, Button, Alert, AlertDescription, Separator, Skeleton } = ui;

  // useStatus owns every read of the backend. `reload` is stable so the two
  // action buttons can refresh without re-creating their own callbacks.
  function useStatus() {
    const [state, setState] = React.useState({ loading: true, error: null, data: null });

    const reload = React.useCallback(() => {
      return host.api
        .fetch("webhooks/status")
        .then(async (res) => {
          const body = await res.json();
          if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
          setState({ loading: false, error: null, data: body });
        })
        .catch((err) => setState({ loading: false, error: String(err.message || err), data: null }));
    }, []);

    React.useEffect(() => {
      reload();
      // The backend polls on its own cadence; re-read periodically so the card
      // reflects a probe or a triage that happened while it was open.
      const timer = setInterval(reload, 15000);
      return () => clearInterval(timer);
    }, [reload]);

    return { ...state, reload };
  }

  function ConnectionBadge({ data, loading, error, hasCredentials }) {
    if (loading) return h(Skeleton, { style: { height: "1rem", width: "5rem" } });
    if (error) return h(Badge, { variant: "destructive" }, "Status unavailable");
    if (!hasCredentials) {
      return h(Badge, { variant: "outline" }, "Setup needed");
    }
    if (data.ok) {
      // Socket Mode reports a healthy connection after the WebSocket opens.
      return h(Badge, { variant: "default" }, data.realtime ? "Listening" : "Connected");
    }
    return h(Badge, { variant: "destructive" }, "Not connected");
  }

  function Identity({ data }) {
    if (!data || !data.ok) return null;
    const parts = [data.teamName, data.userName ? "@" + data.userName : null].filter(Boolean);
    if (parts.length === 0) return null;
    return h(
      "span",
      { style: { color: "var(--muted-foreground)", minWidth: 0, overflowWrap: "anywhere" } },
      parts.join(" · "),
    );
  }

  function MetaRow({ data }) {
    const bits = [];
    if (data.modeLabel) bits.push(data.modeLabel);
    if (data.realtime) {
      bits.push("Trigger: @Kandev or /kandev");
      bits.push("Real-time");
    } else {
      if (data.commandPrefix) bits.push("Trigger: " + data.commandPrefix);
      if (data.pollIntervalSeconds) bits.push("Polls every " + data.pollIntervalSeconds + "s");
      if (Array.isArray(data.channels) && data.channels.length > 0) {
        bits.push(data.channels.length === 1 ? "1 channel" : data.channels.length + " channels");
      }
    }
    if (data.startAgent) bits.push("Starts an agent");
    return h(
      "div",
      { style: { fontSize: "0.8125rem", color: "var(--muted-foreground)" } },
      bits.join(" · "),
    );
  }

  function SetupGuideLink() {
    return h(
      Button,
      { asChild: true, variant: "link", style: { alignSelf: "flex-start", paddingInline: 0, textDecoration: "underline" } },
      h(
        "a",
        {
          href: "https://github.com/kdlbs/kandev-plugin-slack#create-and-configure-a-slack-app",
          target: "_blank",
          rel: "noreferrer noopener",
        },
        "Slack setup guide",
      ),
    );
  }

  function Timestamps({ data }) {
    if (!data || !data.configured) return null;
    const bits = [];
    if (data.checkedAt) bits.push((data.realtime ? "Connected " : "Checked ") + formatWhen(data.checkedAt));
    if (data.scannedAt && !data.realtime) bits.push("Scanned " + formatWhen(data.scannedAt));
    bits.push(
      data.triaged === 1 ? "1 task created" : (data.triaged || 0) + " tasks created",
    );
    return h(
      "div",
      { style: { fontSize: "0.8125rem", color: "var(--muted-foreground)" } },
      bits.join(" · "),
    );
  }

  function Activity({ data }) {
    const recent = data && Array.isArray(data.recent) ? data.recent : [];
    if (recent.length === 0) return null;
    return h(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: "0.5rem" } },
      h(Separator, null),
      h("div", { style: { fontSize: "0.8125rem", fontWeight: 500 } }, "Recent activity"),
      h(
        "ul",
        { style: { display: "flex", flexDirection: "column", gap: "0.375rem", margin: 0, padding: 0, listStyle: "none" } },
        recent.slice(0, 8).map((entry, index) => h(ActivityRow, { key: index, entry })),
      ),
    );
  }

  function ActivityRow({ entry }) {
    const failed = Boolean(entry.error);
    return h(
      "li",
      { style: { display: "flex", gap: "0.5rem", alignItems: "center", fontSize: "0.8125rem" } },
      h(
        "span",
        { style: { color: "var(--muted-foreground)", whiteSpace: "nowrap" } },
        formatWhen(entry.at),
      ),
      h(
        "span",
        { style: { color: failed ? "var(--destructive)" : "inherit", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" } },
        failed ? entry.error : entry.taskTitle || entry.text,
      ),
      entry.permalink
        ? h(
            Button,
            { asChild: true, variant: "link", style: { color: "var(--muted-foreground)" } },
            h("a", { href: entry.permalink, target: "_blank", rel: "noreferrer noopener" }, "Slack"),
          )
        : null,
    );
  }

  function ConnectionHeader({ data, loading, error, hasCredentials, reload }) {
    const { isMobile } = host.useResponsiveBreakpoint();
    const [busy, setBusy] = React.useState(null);
    const [result, setResult] = React.useState(null);

    const run = React.useCallback(
      (key) => {
        setBusy(key);
        setResult(null);
        host.api
          .fetch("webhooks/" + key, { method: "POST" })
          .then(async (res) => {
            const body = await res.json().catch(() => ({}));
            if (key === "test") {
              setResult(
                body.ok
                  ? { ok: true, text: "Authenticated as " + describeIdentity(body) + "." }
                  : { ok: false, text: body.error || `HTTP ${res.status}` },
              );
            } else {
              setResult({ ok: res.ok, text: res.ok ? "Scan queued." : body.error || `HTTP ${res.status}` });
            }
          })
          .catch((err) => setResult({ ok: false, text: String(err.message || err) }))
          .finally(() => {
            setBusy(null);
            reload();
          });
      },
      [reload],
    );

    return h(
      CardHeader,
      { style: { gap: "0.5rem" } },
      h(
        "div",
        {
          style: {
            display: "flex",
            flexDirection: isMobile ? "column" : "row",
            flexWrap: "wrap",
            alignItems: isMobile ? "flex-start" : "center",
            justifyContent: "space-between",
            gap: "0.5rem",
          },
        },
        h(
          "div",
          { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" } },
          h(CardTitle, { role: "heading", "aria-level": 2 }, "Slack connection"),
          h(ConnectionBadge, { data, loading, error, hasCredentials }),
          hasCredentials ? h(Identity, { data }) : null,
        ),
        hasCredentials
          ? h(
              "div",
              { style: { display: "flex", gap: "0.5rem", flexWrap: "wrap" } },
              h(
                Button,
                { type: "button", variant: "outline", disabled: busy !== null, onClick: () => run("test") },
                busy === "test" ? "Testing…" : "Test authentication",
              ),
              data.realtime === false
                ? h(
                    Button,
                    { type: "button", variant: "outline", disabled: busy !== null, onClick: () => run("scan") },
                    busy === "scan" ? "Scanning…" : "Scan now",
                  )
                : null,
            )
          : null,
      ),
      result
        ? h(
            "div",
            {
              role: result.ok ? "status" : "alert",
              style: { fontSize: "0.8125rem", color: result.ok ? "var(--muted-foreground)" : "var(--destructive)" },
            },
            result.text,
          )
        : null,
    );
  }

  function StatusCard() {
    const { loading, error, data, reload } = useStatus();
    // The status relay includes realtime after validating the saved configuration.
    const hasCredentials = typeof data?.realtime === "boolean";
    const showGuide = !hasCredentials || (data.realtime && !data.ok);
    const connectionError = !hasCredentials && data?.error === UNCONFIGURED_HINT ? null : data?.error;

    return h(
      Card,
      null,
      h(ConnectionHeader, { data, loading, error, hasCredentials, reload }),
      !loading
        ? h(
            CardContent,
            { style: { display: "flex", flexDirection: "column", gap: "0.5rem" } },
            showGuide ? h(SetupGuideLink) : null,
            error || connectionError
              ? h(Alert, { variant: "destructive" }, h(AlertDescription, null, error || connectionError))
              : null,
            hasCredentials ? h(MetaRow, { data }) : null,
            hasCredentials ? h(Timestamps, { data }) : null,
            h(Activity, { data }),
          )
        : null,
    );
  }

  return StatusCard;
}

function describeIdentity(body) {
  const parts = [body.teamName, body.userName ? "@" + body.userName : null].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "Slack";
}

// formatWhen renders an ISO timestamp as a short relative age. The card
// refreshes every 15s, so anything more precise than this would just churn.
function formatWhen(iso) {
  if (!iso) return "never";
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "never";
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + "h ago";
  return Math.round(hours / 24) + "d ago";
}

window.registerKandevPlugin(PLUGIN_ID, {
  // initialize may run more than once in a tab as the plugin is disabled and
  // re-enabled. Registration is idempotent and the card owns its own interval
  // via useEffect cleanup, so there is nothing to tear down in destroy.
  initialize(registry, host) {
    registry.registerComponent("plugin-settings", makeStatusCard(host));
  },
});
