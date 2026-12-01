import { searchMpc } from "./mpc.js";

self.onmessage = ({ data }) => {
  try {
    self.postMessage(searchMpc(data));
  } catch (error) {
    console.error(error);
    self.postMessage({ status: "error" });
  }
};
