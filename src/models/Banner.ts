import mongoose, { Schema, type InferSchemaType } from "mongoose";
import { defineModel } from "@/lib/db";

const BannerSchema = new Schema(
  {
    title: { type: String, default: "" },
    subtitle: { type: String, default: "" },
    imageUrl: { type: String, required: true },
    ctaLabel: { type: String, default: "" },
    ctaHref: { type: String, default: "" },
    showTitle: { type: Boolean, default: true },
    showSubtitle: { type: Boolean, default: true },
    showCta: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export type BannerDoc = InferSchemaType<typeof BannerSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const Banner = defineModel("Banner", BannerSchema);
