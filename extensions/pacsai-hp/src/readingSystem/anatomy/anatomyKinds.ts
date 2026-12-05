/**
 * RS-36: what kind of structure a TotalSegmentator class is, for the 3D
 * view's vascular look and the vessels' colours (WeiWei, 6 Dec 2026: "Yes,
 * build it" to the vascular 3D look): a vessel, by kind, or a bone. By the
 * class's raw name (TotalSegmentator 2.15's, every CT task); a display phrase
 * alone decides nothing.
 *
 * A picture's convention, never a claim: nothing here says what a structure
 * is beyond the name its mapping signed (invariant 8).
 *
 * Pure: no window, React, OHIF or vtk.js here.
 */

/**
 * A vessel's kind, for its colour: arteries red, systemic veins blue, the
 * portal system cyan, and the lungs' vessels by the blood they carry (the
 * pulmonary arteries blue-violet, the pulmonary veins rose), as anatomy
 * atlases draw them.
 */
export type VesselKind = 'artery' | 'vein' | 'portal' | 'pulmonaryArtery' | 'pulmonaryVein';

/** TotalSegmentator 2.15's vessels, every CT task's, by kind. */
export const VESSELS: Readonly<Record<string, VesselKind>> = {
  aorta: 'artery',
  aorta_true_lumen: 'artery',
  aorta_false_lumen: 'artery',
  brachiocephalic_trunk: 'artery',
  celiac_trunk: 'artery',
  superior_mesenteric_artery: 'artery',
  renal_arteries: 'artery',
  common_carotid_artery_left: 'artery',
  common_carotid_artery_right: 'artery',
  internal_carotid_artery_left: 'artery',
  internal_carotid_artery_right: 'artery',
  subclavian_artery_left: 'artery',
  subclavian_artery_right: 'artery',
  iliac_artery_left: 'artery',
  iliac_artery_right: 'artery',
  coronary_arteries: 'artery',
  inferior_vena_cava: 'vein',
  superior_vena_cava: 'vein',
  iliac_vena_left: 'vein',
  iliac_vena_right: 'vein',
  brachiocephalic_vein_left: 'vein',
  brachiocephalic_vein_right: 'vein',
  internal_jugular_vein_left: 'vein',
  internal_jugular_vein_right: 'vein',
  venous_sinuses: 'vein',
  portal_vein_and_splenic_vein: 'portal',
  // The liver's own vessels, portal and hepatic veins in one class (MSD's hepatic vessel task).
  liver_vessels: 'portal',
  pulmonary_artery: 'pulmonaryArtery',
  lung_arteries: 'pulmonaryArtery',
  // The legacy lung task's vessels, arteries and veins in one class.
  lung_vessels: 'pulmonaryArtery',
  pulmonary_vein: 'pulmonaryVein',
  lung_veins: 'pulmonaryVein',
};

/**
 * A class's vessel kind, or null for no vessel. A class the table does not
 * know is read by its words; a valve's cusp, an aneurysm, the aortic annulus or
 * a heart chamber is no vessel.
 */
export function vesselKind(rawClass: string | null | undefined): VesselKind | null {
  const c = (rawClass ?? '').trim().toLowerCase();
  if (!c) {
    return null;
  }
  if (Object.prototype.hasOwnProperty.call(VESSELS, c)) {
    return VESSELS[c];
  }
  if (/aneurysm|cusp|annulus|ventric|atri|heart|myocard|outflow/.test(c)) {
    return null;
  }
  const words = c.split(/[_\s]+/);
  const has = (...w: string[]) => w.some(x => words.includes(x));
  if (has('pulmonary', 'lung') && has('artery', 'arteries')) {
    return 'pulmonaryArtery';
  }
  if (has('pulmonary', 'lung') && has('vein', 'veins')) {
    return 'pulmonaryVein';
  }
  if (has('portal') || (has('mesenteric', 'splenic') && has('vein', 'veins'))) {
    return 'portal';
  }
  if (has('vena', 'vein', 'veins', 'venous')) {
    return 'vein';
  }
  if (has('aorta', 'artery', 'arteries', 'trunk')) {
    return 'artery';
  }
  return null;
}

/** TotalSegmentator 2.15's bones (and teeth), every CT task's: named one by one, as muscles share their words. */
const BONES =
  /^(rib_(left|right)_\d{1,2}|vertebrae_([ctls]\d{1,2}|body)|sternum|costal_cartilages|sacrum|skull|clavicula_(left|right)|scapula_(left|right)|humerus_(left|right)|hip_(left|right)|femur_(left|right)|patella|tibia|fibula|tarsal|metatarsal|carpal|metacarpal|phalanges_(feet|hand)|ulna|radius|mandible|upper_jawbone|lower_jawbone|hyoid|zygomatic_arch_(left|right)|styloid_process_(left|right)|teeth_(upper|lower))$/;

/** Whether a class is a bone (a vertebra's level, a rib, the skull, a long bone...). */
export function isBoneClass(rawClass: string | null | undefined): boolean {
  return BONES.test((rawClass ?? '').trim().toLowerCase());
}
