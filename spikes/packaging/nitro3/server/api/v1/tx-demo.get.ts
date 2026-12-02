import { defineHandler } from "nitro/h3";
import { txDemo } from "../../../../common/txdemo";
export default defineHandler(() => txDemo());
