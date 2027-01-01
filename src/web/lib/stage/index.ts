import type { VideoModel } from "../../../shared/drawvideo";
import { cardsScene } from "./cards";
import type { Scene, SceneInput } from "./kit";
import { reelScene } from "./reel";
import { wallScene } from "./wall";

export const makeScene = (model: VideoModel, input: SceneInput): Scene => (model === "cards" ? cardsScene(input) : model === "wall" ? wallScene(input) : reelScene(input));
