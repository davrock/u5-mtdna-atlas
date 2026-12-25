export interface MetaInfo {
  generated_at_utc: string;
  discover_tree_version: string;
  tree_name: string;
  u5_global_testers: number;
  u5_known_origin_testers: number;
  u5a_testers: number;
  u5a_pct: number;
  u5b_testers: number;
  u5b_pct: number;
  u5_ie_testers: number;
  u5_ie_pct: number;
  u5b1d_testers: number;
  u5b1d_ie_testers: number;
  u5b1d1a5_testers: number;
  u5b1d1a5_ie_testers: number;
  clades_mapped: number;
  ancient_total: number;
  ancient_geocoded: number;
  ancient_pending_count: number;
  ancient_female_count: number;
  ancient_male_count: number;
  top_homeland: string;
  top_homeland_pct: number;
}

export interface CountryStat {
  country: string;
  count: number;
  denominator: number | null;
  prevalence_pct: number | null;
  ci95_low: number | null;
  ci95_high: number | null;
  est_living_carriers: number | null;
  is_diaspora: boolean;
}

export interface BranchItem {
  clade: string;
  label: string;
  group: string;
  is_primary: boolean;
  color: string;
  global_testers: number;
  share_of_u5_pct: number;
  ie_count: number;
  tmrca_mean: number | null;
  formed_mean: number | null;
  children_count: number;
  countries: CountryStat[];
  discover_url: string;
}

export interface BiasItem {
  clade: string;
  color: string;
  kits_share_pct: number;
  living_share_pct: number;
  kits: number;
  est_living: number;
}

export interface HeatmapCell {
  clade: string;
  country: string;
  count: number;
  denominator: number | null;
  prevalence_pct: number;
  ci95_low: number | null;
  ci95_high: number | null;
  est_living_carriers: number | null;
}

export interface LttSeries {
  label: string;
  color: string;
  clade_count: number;
  raw: number[];
  light: number[];
  ci: number[];
}

export interface StarburstRow {
  clade: string;
  label: string;
  group: string;
  children_count: number;
  global_testers: number;
  ie_count: number;
  tmrca_mean: number;
  discover_url: string;
}

export interface BottleneckRow {
  clade: string;
  label: string;
  group: string;
  bottleneck_yrs: number;
  formed_mean: number;
  tmrca_mean: number;
  global_testers: number;
  ie_count: number;
  discover_url: string;
}

export interface AncientSample {
  code: string;
  name: string;
  haplogroup: string;
  mrca: string;
  group: string;
  color: string;
  year_mean: number | null;
  year_upper: number | null;
  year_lower: number | null;
  country: string;
  site: string;
  culture: string;
  time_period: string;
  lat: number | null;
  lon: number | null;
  sex: string;
  haplogroup_y: string | null;
  pub: string | null;
  uncertain_placement: boolean;
  ancestors: string[];
  discover_url: string;
}

export interface VariantInfo {
  name: string;
  region: string;
  rate_class: string;
  position: number | null;
  weight?: number | null;
  is_back_mutation?: boolean;
}

export interface LadderStep {
  clade: string;
  label: string;
  global_testers: number;
  ie_count: number;
  formed_mean: number | null;
  tmrca_mean: number | null;
  own_variants: VariantInfo[];
  children_count: number;
}

export interface RecurrentTrap {
  variant: string;
  clade_count: number;
  has_back_mutation: boolean;
  region: string;
  rate_class: string;
  clades: string[];
}

export interface VariantStats {
  total_own_variants: number;
  by_region: Record<string, number>;
  by_rate: Record<string, number>;
  back_mutation_count: number;
  top_recurrent_traps: RecurrentTrap[];
}

export interface LookupClade {
  clade: string;
  label: string;
  group: string;
  color: string;
  parent: string | null;
  ancestors: string[];
  children_count: number;
  ie_count: number;
  global_testers: number;
  formed_mean: number | null;
  tmrca_mean: number | null;
  tmrca_oldest: number | null;
  tmrca_youngest: number | null;
  bottleneck_yrs: number | null;
  own_variants: VariantInfo[];
  coding_count: number;
  hvr_count: number;
  fast_count: number;
  slow_count: number;
  countries: CountryStat[];
  discover_url: string;
}

export interface U5AtlasData {
  meta: MetaInfo;
  branches: BranchItem[];
  bias_comparison: BiasItem[];
  heatmap: {
    countries: string[];
    clades: string[];
    cells: HeatmapCell[];
  };
  ltt: {
    centuries: number[];
    series: Record<string, LttSeries>;
    starbursts: StarburstRow[];
    bottlenecks: BottleneckRow[];
  };
  ancient: {
    geocoded: AncientSample[];
    pending_coords: AncientSample[];
  };
  u5b1d_ladder: LadderStep[];
  variant_stats: VariantStats;
  lookup: LookupClade[];
}
