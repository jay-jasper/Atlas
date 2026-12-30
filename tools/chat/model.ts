// 对话和技能记着的一点设置，和图片放在哪。怎么问 AI 在开发包里。
import { program } from "atlas-sdk";
import { saved } from "../shared/saved";

export const options = saved<{ system: string }>("options", { system: "" });
export const isImage = (file: string) => /\.(png|jpe?g|gif|webp|heic|tiff?)$/i.test(file);
/** 图片抄一份到自己的数据文件夹：AI 只收这里面的，原来的删了对话里也还在。 */
export const keepImages = async (files: string[]): Promise<string[]> => {
  const images = files.filter(isImage);
  return images.length ? program.json<string[]>("chat", ["keep", ...images], { seconds: 60 }) : [];
};
