/**
 * MedZone — Medicine Image Resolver
 * Batch 1 (50 images) + Batch 2 (45 usable images) = 95 total
 *
 * Priority order:
 *   1. Pharmacist-uploaded image (medicine.image from DB)
 *   2. Specific medicine name match (curated map below)
 *   3. Generic name match (catches brands we have no specific photo for)
 *   4. null — caller shows nothing (no misleading fallback)
 *
 * SKIPPED from Batch 2 (unusable):
 *   10_Yasmin_Medicare_Coverage_and_Co_Pay.png  — too small (256x179)
 *   1_Fluconazole_150_mg_Tablet_Fluconazole.png — too small (180x180)
 *   5_Medhhanet.png, 5_Products_Details.png, 8_Product.png — generic placeholders
 */

const BASE = '/images/medicines/'

const MEDICINE_IMAGE_MAP = {
  // ─── BATCH 1 ───────────────────────────────────────────────
  'panadol extra':        '8_Panadol_Extra_Tablets_Price_in_Pakistan.png',
  'panadol':              '8_PANADOL_500MG_TABLET_20X10S_Meri.png',
  'paracetamol':          '5_Paracetamol_With_Caffeine_Panadol.png',
  'calpol':               '7_Calpol_Syrup_at_40_box_Mathura_ID.png',
  'augmentin':            '6_Augmentin_375mg_Tablets_20_s_Antibiotic.png',
  'amoxil':               '3_Amoxil_Amoxicillin_500mg_Capsule.png',
  'cefspan':              '5_Cefspan_200mg_Tablet_10_S_Price_Uses.png',
  'flagyl':               '1_Buy_Flagyl_400_Tablet_online_Uses.png',
  'zithromax':            '2_Z_Pack_Zithromax_Azithromycin_Tablets.png',
  'azomax':               '2_Z_Pack_Zithromax_Azithromycin_Tablets.png',
  'brufen':               '4_Brufen_Tablet_400_Mg_30_PC.png',
  'ponstan':              '2_Ponstan_Forte_500mg_Tablets_20_Coun.png',
  'disprin':              '7_Disprin_Aspirin_Tablets_300mg_Fast.png',
  'amlodipine':           '7_Amlodipine_5mg_Oral_Tablets_in_Blister.png',
  'losartan':             '4_Lozatan_50mg_Tablets_Losartan_50mg.png',
  'lozatan':              '4_Lozatan_50mg_Tablets_Losartan_50mg.png',
  'atorvastatin':         '1_Atorvastatin_Teva_10mg_Tablets_x2.png',
  'gaviscon':             '3_Gaviscon_Double_Action_Aniseed_Liquid.png',
  'imodium':              '4_A_D_Caplets_by_IMODIUM_Fast_Relief.png',
  'loperamide':           '4_A_D_Caplets_by_IMODIUM_Fast_Relief.png',
  'eno':                  '5_Buy_ENO_Lemon_Multipack_Digestive.png',
  'electral':             '7_Electral_FDC_ORS_Pack_of_30_Sachets.png',
  'ors':                  '3_Ors_30Gm_Outlet_Pharmacy_Outlet_Pharmac.png',
  'oral rehydration':     '9_Electral_Powder_for_Replenishing.png',
  'surbex':               '10_Buy_Surbex_Z_30_Tablets_Online_at.png',
  'folic acid':           '6_Folic_Acid_Tablets_5MG_Pharma_mt.png',
  'calcium':              '9_5_pack_Major_Oyster_Shell_Calcium.png',
  'cilavit':              '1_Cilavit_D_200_000_IU_Softgel_High.png',
  'hydrocortisone':       '5_Hydrocortisone_Cream_2_5_Rash_Itch.png',
  'iodex':                '1_Iodex_Power_Gel_Tube_Combo_Buy_at.png',
  'dettol':               '10_Buy_DETTOL_GERM_DEFENCE_ANTISEPTIC.png',
  'antiseptic':           '6_Dettol_Liquid_Antiseptic_Disinfectant.png',
  'chlorhexidine':        '6_Dettol_Liquid_Antiseptic_Disinfectant.png',
  'eye drop':             '5_EM_Eye_Drop_Ear_Drop_Bottle.png',
  'ear drop':             '5_EM_Eye_Drop_Ear_Drop_Bottle.png',
  'nasal spray':          '10_10_Pack_1_oz_30ml_Nasal_Spray_Bottle.png',
  'hamdard safi':         '2_Hamdard_Safi_Blood_Purifier_Syrup.png',
  'cough syrup':          '1_Cough_Syrup_Bottle_Box_Packaging.png',
  'metformin':            '9_Practi_Metformin_500mg_Oral_Unit.png',

  // ─── BATCH 2 ───────────────────────────────────────────────
  'ciprofloxacin':        '7_Cipro_Ciprofloxacin_500mg_Tablets.png',
  'cipro':                '7_Cipro_Ciprofloxacin_500mg_Tablets.png',
  'novidat':              '10_Ciprofloaxin_500mg_Tablets_Pharmacy.png',
  'amoxicillin':          '3_Amoxicillin_Oral_Suspension_125mg.png',
  'azithromycin':         '3_Azithromycin_500_mg_Tablets_Sandoz.png',
  'clarithromycin':       '2_Clarithromycin_500mg_Tablets_CLARISTEL.png',
  'klaricid':             '8_Clarie_500_Clarithromycin_500_mg.png',
  'clarie':               '8_Clarie_500_Clarithromycin_500_mg.png',
  'doxycycline':          '1_Doxycycline_Uses_Dosage_Side_Effects.png',
  'vibramycin':           '1_Doxycycline_Uses_Dosage_Side_Effects.png',
  'clindamycin':          '6_Clindamycin_300_mg_Capsules_Clindor.png',
  'dalacin':              '6_Clindamycin_300_mg_Capsules_Clindor.png',
  'metronidazole':        '5_Buy_Metronidazole_Tablets_Online.png',
  'cefuroxime':           '4_Cefuroxime_Axetil_Tablet_Manufacturer.png',
  'zinnat':               '4_Cefuroxime_Axetil_Tablet_Manufacturer.png',
  'fluconazole':          '1_Fluconazole_150_mg_Tablet_Fluconazole.png',
  'diflucan':             '1_Fluconazole_150_mg_Tablet_Fluconazole.png',
  'terbinafine':          '3_Terbinafine_250mg_tablets.png',
  'lamisil':              '10_Terbinafine_Hydrochloride_Tablets.png',
  'ketoconazole':         '3_Nizoral_Ketoconazole_Shampoo_2_Bottle.png',
  'nizoral':              '3_Nizoral_Ketoconazole_Shampoo_2_Bottle.png',
  'acyclovir':            '8_Acyclovir_Dispersible_Tablets_IP.png',
  'zovirax':              '4_Aciclovir_400mg_56_tablets_AestheticsRX.png',
  'albendazole':          '5_ALBENDAZOLE_400MG_TABLETS.png',
  'zentel':               '5_ALBENDAZOLE_400MG_TABLETS.png',
  'mebendazole':          '6_Mebendazole_Tablet_100mg_100_s_Guardian.png',
  'vermox':               '6_Mebendazole_Tablet_100mg_100_s_Guardian.png',
  'artemether':           '5_Artemether_80_mg_Lumefantrine_480.png',
  'coartem':              '5_Artemether_80_mg_Lumefantrine_480.png',
  'omeprazole':           '4_BuyOmeprazole_20mg_28_capsules_Onlin.png',
  'risek':                '4_BuyOmeprazole_20mg_28_capsules_Onlin.png',
  'omez':                 '4_BuyOmeprazole_20mg_28_capsules_Onlin.png',
  'esomeprazole':         '9_Esomeprazole_Gastro_Resistant_Tablets.png',
  'nexium':               '9_Esomeprazole_Gastro_Resistant_Tablets.png',
  'lactulose':            '2_Lactulose_Solution_Gentle_Relief.png',
  'duphalac':             '10_Lactulose_Duphalac_Shinagawa_Pharmac.png',
  'glucose':              '4_Glucose_Powder_33DE_500g_jar_Sos.png',
  'dextrose':             '4_Glucose_Powder_33DE_500g_jar_Sos.png',
  'nifedipine':           '1_Nifedipine_20_Mg_Tablet_10_10_Alu.png',
  'adalat':               '1_Nifedipine_20_Mg_Tablet_10_10_Alu.png',
  'diclofenac injection': '9_DICLOFENAC_SODIUM_INJECTION_Pokupharma.png',
  'diclofenac':           '10_Diclofenac_Sodium_50mg_Morgeana_B2B.png',
  'ibuprofen':            '8_Ibuprofen_100mg_5ml_Oral_Suspension.png',
  'mefenamic':            '8_PONSTAN_Mefenamic_500mg_1_Tablet.png',
  'prednisolone':         '2_Prednisolone_5mg_28x_Tablets_YouCan.png',
  'deltacortril':         '2_Prednisolone_5mg_28x_Tablets_YouCan.png',
  'dexamethasone':        '6_Fichier_Dexamethasone_phosphate_for.png',
  'decadron':             '6_Fichier_Dexamethasone_phosphate_for.png',
  'levothyroxine':        '9_Thyroxine_levothyroxine_50_mcg_Tablet.png',
  'eltroxin':             '3_Buy_Euthyrox_Levothyroxine_50mcg.png',
  'euthyrox':             '3_Buy_Euthyrox_Levothyroxine_50mcg.png',
  'carbamazepine':        '9_Mazopine_200_Tablet_Carbamazepine.png',
  'tegretol':             '9_Mazopine_200_Tablet_Carbamazepine.png',
  'mazopine':             '9_Mazopine_200_Tablet_Carbamazepine.png',
  'sodium valproate':     '6_Sodium_Valproate_200mg_at_40_stripe.png',
  'epival':               '6_Sodium_Valproate_200mg_at_40_stripe.png',
  'hydroxyzine':          '6_Hydroxyzine_25mg_Helozine_25_Table.png',
  'atarax':               '6_Hydroxyzine_25mg_Helozine_25_Table.png',
  'salbutamol':           '7_Ventolin_Evohaler_Salbutamol_Inhaler.png',
  'ventolin':             '2_Ventolin_salbutamol_100mcg_per_actuation.png',
  'asthalin':             '2_Ventolin_salbutamol_100mcg_per_actuation.png',
  'budesonide':           '8_Budesonide_Formoterol_Inhaler_Asthma.png',
  'symbicort':            '8_Budesonide_Formoterol_Inhaler_Asthma.png',
  'phenergan':            '10_Phenergan_5_mg_5_ml_Oral_Solution.png',
  'promethazine':         '1_100ml_Phenergan_Promethazine_Syrup.png',
  'calamine':             '7_Calamine_Lotion_4_oz_Calamine_Lotion.png',
  'vitamin b':            '7_VITAMIN_B_COMP_INJ_2ml_Raheeg_Medica.png',
  'neurobion':            '7_VITAMIN_B_COMP_INJ_2ml_Raheeg_Medica.png',
  'vitamin d':            '1_Cilavit_D_200_000_IU_Softgel_High.png',
  'vitamin':              '2_Surbex_Z_Uses_Dosage_Side_Effects.png',
}

export function getMedicineImage(medicine) {
  if (!medicine) return null

  // Priority 1: pharmacist-uploaded photo always wins
  if (medicine.image && medicine.image.trim() !== '') {
    return medicine.image
  }

  const nameLower = (medicine.name || '').toLowerCase().trim()
  const genericLower = (medicine.genericName || '').toLowerCase().trim()

  // Longest keys first so "panadol extra" beats "panadol",
  // "diclofenac injection" beats "diclofenac"
  const keys = Object.keys(MEDICINE_IMAGE_MAP)
    .sort((a, b) => b.length - a.length)

  // Try brand name first
  for (const key of keys) {
    if (nameLower.startsWith(key) || nameLower.includes(key)) {
      return BASE + MEDICINE_IMAGE_MAP[key]
    }
  }

  // Try generic name (catches brands we have no specific brand photo for,
  // e.g. "Ospamox" has no photo but its generic "amoxicillin" does)
  for (const key of keys) {
    if (genericLower && (genericLower.startsWith(key) || genericLower.includes(key))) {
      return BASE + MEDICINE_IMAGE_MAP[key]
    }
  }

  // No match — show nothing, no misleading fallback
  return null
}