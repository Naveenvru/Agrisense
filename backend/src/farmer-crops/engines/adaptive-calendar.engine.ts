import { Injectable } from '@nestjs/common';
import { Fao56IrrigationEngine } from './fao56-irrigation.engine';

export interface AdaptiveCalendarEvent {
  eventDate: string;
  taskName: string;
  taskDescription: string;
  generatedByWeather: true;
  generatedByAi: false;
}

@Injectable()
export class AdaptiveCalendarEngine {
  suggest(
    irrigation: ReturnType<Fao56IrrigationEngine['calculate']>,
    existingEvents: Array<{
      eventDate: Date | string;
      taskName: string;
      isCancelled?: boolean;
    }>,
  ): AdaptiveCalendarEvent[] {
    if (!irrigation.supportedCrop) return [];
    const suggestions: AdaptiveCalendarEvent[] = [];

    for (const day of irrigation.daily) {
      if (day.forecastRainfallMm >= 10 && !this.hasMatchingEvent(existingEvents, day.date, /drain|rain|waterlog/i)) {
        suggestions.push({
          eventDate: day.date,
          taskName: 'Inspect field drainage after forecast rainfall',
          taskDescription: `OpenWeather forecasts ${day.forecastRainfallMm} mm of rainfall. Check drainage and crop condition after rain; this is a monitoring reminder, not a flood prediction.`,
          generatedByWeather: true,
          generatedByAi: false,
        });
      }
      if (
        day.action === 'check-soil-moisture'
        && !this.hasMatchingEvent(existingEvents, day.date, /irrigat|soil moisture|root-zone/i)
      ) {
        suggestions.push({
          eventDate: day.date,
          taskName: 'Check root-zone soil moisture before irrigation',
          taskDescription: `The FAO-56 Hargreaves-Samani screening estimates ${day.forecastWaterDeficitMm} mm net water deficit after forecast rainfall. Confirm root-zone moisture and local guidance before irrigating.`,
          generatedByWeather: true,
          generatedByAi: false,
        });
      }
    }

    return suggestions;
  }

  private hasMatchingEvent(
    events: Array<{ eventDate: Date | string; taskName: string; isCancelled?: boolean }>,
    day: string,
    taskPattern: RegExp,
  ): boolean {
    return events.some((event) => {
      if (event.isCancelled) return false;
      const eventDay = new Date(event.eventDate).toISOString().slice(0, 10);
      return eventDay === day && taskPattern.test(event.taskName);
    });
  }
}
