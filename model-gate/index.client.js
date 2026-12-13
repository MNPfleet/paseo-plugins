import { ModelGateSurface } from './client/model-gate.js';
export default function contribute(client) {
    client.addSurface("model-gate-main", ModelGateSurface);
    client.addSidebarItem({
        id: "model-gate",
        title: "Model Gate",
        icon: "Shield",
        surface: "model-gate-main",
    });
    return () => { };
}
