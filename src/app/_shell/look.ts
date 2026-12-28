/** Which version of the look ollie sees (D-072). Kept on the device, because it is about the device. */
export const LOOK_KEY = "orion-look";

/** Runs before the first paint. Dark unless ollie chose to match the phone. */
export const applyLook = `try{if(localStorage.getItem("${LOOK_KEY}")==="device")document.documentElement.dataset.look="device"}catch{}`;
