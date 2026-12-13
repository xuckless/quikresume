// A stand-in for the extension APIs so the built side panel renders a scene (panel.html?s=<scene>).
(() => {
    const scene = window.SCENES[new URLSearchParams(location.search).get("s")] ?? window.SCENES.match;
    const event = () => ({ addListener() {}, removeListener() {} });
    const replies = {
        status: { paired: true, user: { id: "u1", name: "Jordan Lee", email: "jordan.lee@example.com", image: "" } },
        "tab-state": scene.state,
        "linkedin-state": scene.linkedin ?? { phase: "idle" },
        variants: { variants: [{ id: "v1", name: "Frontend · 2026", labels: [] }, { id: "v2", name: "Full-stack", labels: [] }] },
    };
    window.chrome = {
        runtime: { sendMessage: async m => structuredClone(replies[m.type] ?? null), onMessage: event() },
        tabs: {
            query: async () => [{ id: 1 }],
            get: async () => ({ id: 1, url: scene.tabUrl ?? scene.state.posting?.url ?? "" }),
            sendMessage: async () => ({ loginWall: false }),
            update: async () => undefined,
            onActivated: event(), onUpdated: event(),
        },
        storage: { local: { get: async () => ({ fabEnabled: true }), set: async () => undefined } },
    };
    if (scene.scrollTo) {
        addEventListener("load", () => setTimeout(() => {
            const h = [...document.querySelectorAll("h2")].find(e => e.textContent.trim() === scene.scrollTo);
            const card = h?.closest(".card");
            if (card) scrollTo(0, card.getBoundingClientRect().top + scrollY - 14);
        }, 400));
    }
})();
