export interface SoilGridsProfile {
  pH: number | null;
  sandPercent: number | null;
  clayPercent: number | null;
  siltPercent: number | null;
  organicCarbonGPerKg: number | null;
  nitrogenGPerKg: number | null;
  bulkDensityGPerCm3: number | null;
}

export interface SoilGridsUncertainty {
  pHIqrWidth: number | null;
  sandIqrWidth: number | null;
  clayIqrWidth: number | null;
}

export type SoilMeasurementType =
  | 'modeled_spatial_estimate'
  | 'laboratory_measurement'
  | 'unavailable';

export interface DetailedSoilGridsProfile {
  topsoil: SoilGridsProfile;
  subsoil: SoilGridsProfile | null;
  depthsReturned: string[];
  hasSubsoilDepth: boolean;
  uncertainty: SoilGridsUncertainty;
  spatialResolutionMeters: number;
  source: string;
  measurementType?: SoilMeasurementType;
  providerNote?: string;
  retrievedAt: string;
}

export interface SoilGridsDepthValues {
  label?: string;
  values?: Record<string, number | null | undefined>;
}

export interface SoilGridsLayer {
  name?: string;
  unit_measure?: {
    d_factor?: number;
    target_units?: string;
    mapped_units?: string;
  };
  depths?: SoilGridsDepthValues[];
}

export interface SoilGridsResponse {
  properties?: {
    layers?: SoilGridsLayer[];
  };
}
