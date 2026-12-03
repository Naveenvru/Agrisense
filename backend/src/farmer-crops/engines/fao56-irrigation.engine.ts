import { Injectable } from '@nestjs/common';

export interface IrrigationForecastItem {
  forecastDate: Date | string;
  temperature: number;
  rainfall: number;
  rainProbability: number;
}

interface CropCoefficientProfile {
  initial: number;
  midSeason: number;
  endSeason: number;
  stageFractions: [number, number, number, number];
}

const CROP_COEFFICIENTS: Record<string, CropCoefficientProfile> = {
  chilli: { initial: 0.6, midSeason: 1.05, endSeason: 0.8, stageFractions: [0.2, 0.25, 0.35, 0.2] },
  cotton: { initial: 0.35, midSeason: 1.15, endSeason: 0.5, stageFractions: [0.2, 0.3, 0.3, 0.2] },
  maize: { initial: 0.3, midSeason: 1.2, endSeason: 0.6, stageFractions: [0.2, 0.25, 0.35, 0.2] },
  onion: { initial: 0.7, midSeason: 1.05, endSeason: 0.75, stageFractions: [0.15, 0.25, 0.4, 0.2] },
  paddy: { initial: 1.05, midSeason: 1.2, endSeason: 0.9, stageFractions: [0.2, 0.2, 0.4, 0.2] },
  potato: { initial: 0.5, midSeason: 1.15, endSeason: 0.75, stageFractions: [0.2, 0.25, 0.35, 0.2] },
  rice: { initial: 1.05, midSeason: 1.2, endSeason: 0.9, stageFractions: [0.2, 0.2, 0.4, 0.2] },
  soybean: { initial: 0.4, midSeason: 1.15, endSeason: 0.5, stageFractions: [0.15, 0.25, 0.4, 0.2] },
  tomato: { initial: 0.6, midSeason: 1.15, endSeason: 0.8, stageFractions: [0.2, 0.25, 0.35, 0.2] },
  wheat: { initial: 0.3, midSeason: 1.15, endSeason: 0.25, stageFractions: [0.15, 0.25, 0.4, 0.2] },
};

interface DailyForecast {
  date: string;
  minimumTemperatureC: number;
  maximumTemperatureC: number;
  meanTemperatureC: number;
  forecastRainfallMm: number;
  rainProbabilityPercent: number;
  referenceEvapotranspirationMm: number;
  cropCoefficient: number;
  cropEvapotranspirationMm: number;
  forecastWaterDeficitMm: number;
  action: 'check-soil-moisture' | 'no-deficit-indicated';
}

@Injectable()
export class Fao56IrrigationEngine {
  calculate(input: {
    cropName: string;
    sowingDate: Date;
    durationDays: number;
    latitude: number;
    forecasts: IrrigationForecastItem[];
    asOf?: Date;
  }) {
    const cropKey = input.cropName.toLowerCase().replace(/[^a-z]/g, '');
    const ruleKey = cropKey.startsWith('mango') ? 'mango'
      : cropKey.startsWith('paddy') ? 'paddy'
        : cropKey;
    const profile = CROP_COEFFICIENTS[ruleKey];
    if (!profile) {
      return {
        method: 'FAO-56 Hargreaves-Samani',
        supportedCrop: false,
        daily: [] as DailyForecast[],
        limitation: 'No crop-coefficient profile is available for this catalog crop.',
      };
    }

    const grouped = new Map<string, {
      temperatures: number[];
      rainfallMm: number;
      rainProbability: number;
      count: number;
    }>();
    for (const forecast of input.forecasts) {
      const date = new Date(forecast.forecastDate);
      if (!Number.isFinite(date.getTime()) || !Number.isFinite(forecast.temperature)) continue;
      const day = date.toISOString().slice(0, 10);
      const current = grouped.get(day) ?? {
        temperatures: [],
        rainfallMm: 0,
        rainProbability: 0,
        count: 0,
      };
      current.temperatures.push(forecast.temperature);
      current.rainfallMm += Number.isFinite(forecast.rainfall) ? Math.max(0, forecast.rainfall) : 0;
      current.rainProbability = Math.max(
        current.rainProbability,
        Number.isFinite(forecast.rainProbability) ? forecast.rainProbability : 0,
      );
      current.count += 1;
      grouped.set(day, current);
    }

    const daily = [...grouped.entries()]
      .filter(([, values]) => values.count >= 3)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([day, values]): DailyForecast => {
        const minimumTemperatureC = Math.min(...values.temperatures);
        const maximumTemperatureC = Math.max(...values.temperatures);
        const meanTemperatureC = values.temperatures.reduce((sum, value) => sum + value, 0)
          / values.temperatures.length;
        const date = new Date(`${day}T00:00:00.000Z`);
        const eto = this.hargreavesSamani(
          minimumTemperatureC,
          maximumTemperatureC,
          meanTemperatureC,
          input.latitude,
          date,
        );
        const cropCoefficient = this.cropCoefficientForDay(
          profile,
          input.sowingDate,
          input.durationDays,
          date,
        );
        const etc = eto * cropCoefficient;
        const forecastWaterDeficit = Math.max(0, etc - values.rainfallMm);
        return {
          date: day,
          minimumTemperatureC: this.round(minimumTemperatureC),
          maximumTemperatureC: this.round(maximumTemperatureC),
          meanTemperatureC: this.round(meanTemperatureC),
          forecastRainfallMm: this.round(values.rainfallMm),
          rainProbabilityPercent: Math.round(values.rainProbability),
          referenceEvapotranspirationMm: this.round(eto),
          cropCoefficient: this.round(cropCoefficient),
          cropEvapotranspirationMm: this.round(etc),
          forecastWaterDeficitMm: this.round(forecastWaterDeficit),
          action: forecastWaterDeficit >= 2
            ? 'check-soil-moisture'
            : 'no-deficit-indicated',
        };
      });

    return {
      method: 'FAO-56 Hargreaves-Samani',
      coefficientSource: 'Typical single-crop Kc values; stage fractions are scaled to the crop catalog duration.',
      supportedCrop: true,
      rainfallCreditAssumption: 'Forecast rainfall is fully credited; runoff and effective rainfall are not measured.',
      decisionLimit: 'Use the calculated deficit as a screening signal only. Check root-zone soil moisture before irrigating; soil water depletion and field capacity are not measured.',
      daily,
    };
  }

  private hargreavesSamani(
    minimum: number,
    maximum: number,
    mean: number,
    latitude: number,
    date: Date,
  ): number {
    if (
      !Number.isFinite(latitude)
      || latitude < -90
      || latitude > 90
      || maximum < minimum
      || mean <= -17.8
    ) return 0;

    const dayOfYear = Math.floor(
      (Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
        - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86_400_000,
    );
    const latitudeRadians = latitude * Math.PI / 180;
    const inverseDistance = 1 + 0.033 * Math.cos((2 * Math.PI * dayOfYear) / 365);
    const solarDeclination = 0.409 * Math.sin((2 * Math.PI * dayOfYear) / 365 - 1.39);
    const sunsetAngle = Math.acos(
      Math.max(-1, Math.min(1, -Math.tan(latitudeRadians) * Math.tan(solarDeclination))),
    );
    const extraterrestrialRadiationMj = (24 * 60 / Math.PI) * 0.0820 * inverseDistance
      * (
        sunsetAngle * Math.sin(latitudeRadians) * Math.sin(solarDeclination)
        + Math.cos(latitudeRadians) * Math.cos(solarDeclination) * Math.sin(sunsetAngle)
      );
    const radiationMm = Math.max(0, extraterrestrialRadiationMj) / 2.45;
    return Math.max(
      0,
      0.0023 * (mean + 17.8) * Math.sqrt(Math.max(0, maximum - minimum)) * radiationMm,
    );
  }

  private cropCoefficientForDay(
    profile: CropCoefficientProfile,
    sowingDate: Date,
    durationDays: number,
    forecastDate: Date,
  ): number {
    const duration = Math.max(1, durationDays);
    const elapsed = Math.max(
      0,
      Math.floor((forecastDate.getTime() - new Date(sowingDate).getTime()) / 86_400_000),
    );
    const progress = elapsed / duration;
    const [initial, development, midSeason, lateSeason] = profile.stageFractions;
    if (progress < initial) return profile.initial;
    if (progress < initial + development) {
      const fraction = (progress - initial) / development;
      return profile.initial + fraction * (profile.midSeason - profile.initial);
    }
    if (progress < initial + development + midSeason) return profile.midSeason;
    if (progress < initial + development + midSeason + lateSeason) {
      const fraction = (progress - initial - development - midSeason) / lateSeason;
      return profile.midSeason + fraction * (profile.endSeason - profile.midSeason);
    }
    return profile.endSeason;
  }

  private round(value: number): number {
    return Math.round(value * 10) / 10;
  }
}
