import { Task, CropTimelineEvent, CalendarStats, TaskPriority, TaskType, CropType } from '../types';
import { apiClient } from '@/lib/axios';

export interface CalendarOverview {
  stats: CalendarStats;
  todayTasks: Task[];
  upcomingTasks: Task[];
  events: Task[];
  timeline: CropTimelineEvent[];
}

interface RawCalendarEvent {
  id: string | number;
  taskName?: string | null;
  type?: string | null;
  eventDate?: string | Date | null;
  time?: string | null;
  priority?: string | null;
  isCompleted?: boolean | null;
  estimatedDuration?: string | null;
  taskDescription?: string | null;
  farmerCrop?: {
    cropVariety?: string | null;
    crop?: { cropName?: string | null } | null;
    parcel?: { id?: string | number | null; parcelName?: string | null } | null;
  } | null;
}

export class CalendarService {
  private static toDateString(value: string | Date | null | undefined): string {
    if (!value) return '';
    if (typeof value === 'string') return value.slice(0, 10);
    return value.toISOString().slice(0, 10);
  }

  private static mapRawEvents(rawEvents: RawCalendarEvent[]): Task[] {
    const todayStr = CalendarService.toDateString(new Date());
    return rawEvents.map((e) => {
      const eventDateStr = CalendarService.toDateString(e.eventDate);
      let status: 'Pending' | 'Completed' | 'Overdue' = 'Pending';
      if (e.isCompleted) {
        status = 'Completed';
      } else if (eventDateStr && eventDateStr < todayStr) {
        status = 'Overdue';
      }

      const cropName = e.farmerCrop?.crop?.cropName || e.farmerCrop?.cropVariety || 'Other';

      return {
        id: String(e.id),
        title: e.taskName || 'Untitled registered activity',
        type: (e.type || 'Other') as TaskType,
        date: eventDateStr,
        time: e.time || 'Time not recorded',
        priority: (e.priority || 'Not recorded') as TaskPriority,
        status,
        farmId: String(e.farmerCrop?.parcel?.id || ''),
        farmName: e.farmerCrop?.parcel?.parcelName || 'Farm name not recorded',
        parcelId: String(e.farmerCrop?.parcel?.id || ''),
        parcelName: e.farmerCrop?.parcel?.parcelName || 'Parcel name not recorded',
        crop: cropName as CropType,
        estimatedDuration: e.estimatedDuration || 'Not recorded',
        requiredEquipment: [],
        notes: e.taskDescription || '',
      };
    });
  }

  private static computeStats(events: Task[]): CalendarStats {
    const todayStr = new Date().toISOString().split('T')[0];
    const dueToday = events.filter((e) => e.date === todayStr && e.status !== 'Completed').length;
    const highPriority = events.filter((e) => e.priority === 'High' || e.priority === 'Critical').length;
    const upcomingHarvests = events.filter((e) => e.title.toLowerCase().includes('harvest')).length;

    return {
      dueToday,
      highPriority,
      upcomingHarvests,
      weatherRisk: 'Not available',
      aiPlanningStatus: 'Not available',
    };
  }

  private static toTimeline(events: Task[], crop?: string): CropTimelineEvent[] {
    if (events.length === 0) return [];
    const todayStr = new Date().toISOString().split('T')[0];
    const filtered = crop ? events.filter((e) => e.crop.toLowerCase() === crop.toLowerCase()) : events;
    return filtered.map((e) => ({
      id: e.id,
      crop: e.crop,
      stage: null,
      expectedDate: e.date,
      isCurrent: e.date === todayStr,
      isCompleted: e.status === 'Completed',
      description: e.notes || e.title,
    }));
  }

  static async getOverview(): Promise<CalendarOverview> {
    const response = await apiClient.get('/calendar');
    const raw = response.data?.data ?? response.data ?? [];
    const events = Array.isArray(raw) ? this.mapRawEvents(raw as RawCalendarEvent[]) : [];
    const todayStr = new Date().toISOString().split('T')[0];
    return {
      stats: this.computeStats(events),
      todayTasks: events.filter((t) => t.date === todayStr),
      upcomingTasks: events
        .filter((t) => t.date > todayStr)
        .sort((a, b) => a.date.localeCompare(b.date)),
      events,
      timeline: this.toTimeline(events),
    };
  }

  static async getCalendarEvents(start?: string, end?: string): Promise<Task[]> {
    const response = await apiClient.get('/calendar');
    const raw = response.data?.data ?? response.data ?? [];
    if (!Array.isArray(raw)) return [];
    const tasks = this.mapRawEvents(raw as RawCalendarEvent[]);
    if (start && end) {
      return tasks.filter((t) => t.date >= start && t.date <= end);
    }
    return tasks;
  }

  static async completeTask(id: string): Promise<Task> {
    const response = await apiClient.patch(`/calendar/events/${encodeURIComponent(id)}/complete`);
    const event = response.data?.data;
    if (!event) throw new Error('Calendar completion response did not include the updated event');
    return this.mapRawEvents([event as RawCalendarEvent])[0];
  }

  static async rescheduleTask(id: string, eventDate: string): Promise<Task> {
    const response = await apiClient.patch(`/calendar/events/${encodeURIComponent(id)}/reschedule`, {
      eventDate,
    });
    const event = response.data?.data;
    if (!event) throw new Error('Calendar reschedule response did not include the updated event');
    return this.mapRawEvents([event as RawCalendarEvent])[0];
  }

  static async cancelTask(id: string): Promise<void> {
    await apiClient.patch(`/calendar/events/${encodeURIComponent(id)}/cancel`);
  }

  static async getStats(): Promise<CalendarStats> {
    const events = await this.getCalendarEvents();
    return this.computeStats(events);
  }

  static async getTodayTasks(): Promise<Task[]> {
    const events = await this.getCalendarEvents();
    const todayStr = new Date().toISOString().split('T')[0];
    return events.filter((t) => t.date === todayStr);
  }

  static async getUpcomingTasks(): Promise<Task[]> {
    const events = await this.getCalendarEvents();
    const todayStr = new Date().toISOString().split('T')[0];
    return events.filter((t) => t.date > todayStr).sort((a, b) => a.date.localeCompare(b.date));
  }

  static async getOverdueTasks(): Promise<Task[]> {
    const events = await this.getCalendarEvents();
    return events.filter((t) => t.status === 'Overdue');
  }

  static async getCropTimeline(crop?: string): Promise<CropTimelineEvent[]> {
    const events = await this.getCalendarEvents();
    return this.toTimeline(events, crop);
  }
}
