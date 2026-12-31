// 对话和技能记着的一点设置，和图片放在哪。怎么问 AI 在开发包里。
import { kept } from "atlas-sdk";
import { saved } from "../shared/saved";

export const options = saved<{ system: string }>("options", { system: "" });
export const isImage = (file: string) => /\.(png|jpe?g|gif|webp|heic|tiff?)$/i.test(file);
/** 图片请 Atlas 长久留一份：AI 只收它替工具留着的，原来的删了对话里也还在。 */
export const keepImages = async (files: string[]): Promise<string[]> => {
  const images = files.filter(isImage);
  return images.length ? kept.add(images) : [];
};
