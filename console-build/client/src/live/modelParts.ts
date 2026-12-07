// cam04cctv-v1.onnx, shipped as 8 MB parts.
//
// Why parts: the console's serving route drops the single ~78 MB weights
// response mid-transfer ("Failed to fetch") while ~10 MB responses (the
// ReID model) arrive fine — so the rack weights are split into 11 parts
// of 8,000,000 bytes (last part 1,712,564) and reassembled in the browser
// before the ONNX session is created. The parts are byte-identical slices
// of the operator's original cam04cctv-v1.onnx (md5 e7595a80d3ab75c32e2b6d051e080e58);
// concatenating them in order reproduces the file exactly.

import part00 from "../assets/models/parts/cam04cctv-v1.part-00.onnx";
import part01 from "../assets/models/parts/cam04cctv-v1.part-01.onnx";
import part02 from "../assets/models/parts/cam04cctv-v1.part-02.onnx";
import part03 from "../assets/models/parts/cam04cctv-v1.part-03.onnx";
import part04 from "../assets/models/parts/cam04cctv-v1.part-04.onnx";
import part05 from "../assets/models/parts/cam04cctv-v1.part-05.onnx";
import part06 from "../assets/models/parts/cam04cctv-v1.part-06.onnx";
import part07 from "../assets/models/parts/cam04cctv-v1.part-07.onnx";
import part08 from "../assets/models/parts/cam04cctv-v1.part-08.onnx";
import part09 from "../assets/models/parts/cam04cctv-v1.part-09.onnx";
import part10 from "../assets/models/parts/cam04cctv-v1.part-10.onnx";

export const CAM04_PART_URLS: string[] = [
  part00, part01, part02, part03, part04, part05,
  part06, part07, part08, part09, part10,
];

export const CAM04_TOTAL_BYTES = 81_712_564;

// yolov8n.onnx — the person detector, shipped as 2 parts of
// 8,000,000 bytes (last part 4,746,222).
//
// This is the fine-tuned person model in weights/yolov8n.pt
// (md5 36a7051acd86ad4edba47bb562e3c80c), exported to ONNX with
// ultralytics 8.4.193, imgsz 640, opset 14, fixed input, no NMS
// baked in. Verified with onnxruntime: input "images" [1,3,640,640],
// output [1,5,8400], names metadata {0: 'person'} — one class, not
// the 80-class COCO head. The lab still passes the COCO name list
// and keeps only "person"; class 0 is that score. 12,746,222
// bytes, md5 b3a0ba9e9ef0c6bd8536667f28d15282; concatenating the
// parts in order reproduces the file exactly (md5-verified).
// It is bundled and auto-loaded so person tracking is ON by
// default — before this, the person detector was an optional file
// pick that was never picked, so every run fell back to rack-only
// mode, no person tracks ever appeared, and carrying confirmation
// had only the weak equipment-track signal. (The rack model
// cannot supply persons instead: cam04cctv-v1's own ONNX names
// metadata lists exactly three classes — dumbbell / weight_plate
// / barbell.)

import personPart00 from "../assets/models/parts/yolov8n.part-00.onnx";
import personPart01 from "../assets/models/parts/yolov8n.part-01.onnx";

export const PERSON_PART_URLS: string[] = [personPart00, personPart01];

export const PERSON_TOTAL_BYTES = 12_746_222;
