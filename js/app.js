import { setSync } from "./sheets.js";
import { render, setTab, closeModal, saveModal, applyUndo, handleConnectClick } from "./ui.js";

document.querySelectorAll(".nav-btn").forEach(btn => {
  btn.onclick = () => setTab(btn.dataset.tab);
});
document.getElementById("bannerConnectBtn").onclick = handleConnectClick;
document.getElementById("mClose").onclick = closeModal;
document.getElementById("mSave").onclick = saveModal;
document.getElementById("modalBackdrop").onclick = (e) => {
  if (e.target.id === "modalBackdrop") closeModal();
};
document.getElementById("toastUndo").onclick = applyUndo;

setSync("err", "Disconnected");
render();
