import mongoose, { Schema, type InferSchemaType } from "mongoose";
import { defineModel } from "@/lib/db";

const GalleryItemSchema = new Schema(
  {
    mediaType: { type: String, enum: ["image", "video"], required: true },
    url: { type: String, required: true },
    publicId: { type: String, default: "" },
    title: { type: String, default: "" },
    order: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export type GalleryItemDoc = InferSchemaType<typeof GalleryItemSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const GalleryItem = defineModel("GalleryItem", GalleryItemSchema);
