import { ROUTES } from './routes';
import { 
  LayoutDashboard, 
  Leaf, 
  CloudRain, 
  LineChart, 
  ShoppingBasket,
  CalendarDays, 
  Sprout,
  BrainCircuit, 
  Bug, 
  FileText, 
  FolderOpen,
  Settings,
  LucideIcon
} from 'lucide-react';

export interface SidebarItem {
  title: string;
  icon: LucideIcon;
  href: string;
  roles?: ('farmer' | 'buyer' | 'admin')[];
  badge?: string;
}

export const SIDEBAR_ITEMS: SidebarItem[] = [
  {
    title: 'Marketplace',
    icon: ShoppingBasket,
    href: ROUTES.MARKETPLACE,
    roles: ['buyer', 'farmer', 'admin'],
    badge: 'Direct',
  },
  {
    title: 'Dashboard',
    icon: LayoutDashboard,
    href: ROUTES.DASHBOARD,
    roles: ['farmer', 'admin'],
  },
  {
    title: 'My Farm',
    icon: Leaf,
    href: ROUTES.FARM,
    roles: ['farmer'],
  },
  {
    title: 'Crop Calendar',
    icon: CalendarDays,
    href: ROUTES.CALENDAR,
    roles: ['farmer'],
  },
  {
    title: 'Crop Advisory',
    icon: Sprout,
    href: ROUTES.RECOMMENDATIONS,
    roles: ['farmer', 'admin'],
  },
  {
    title: 'Weather',
    icon: CloudRain,
    href: ROUTES.WEATHER,
    roles: ['farmer', 'buyer', 'admin'],
  },
  {
    title: 'Market Mandis',
    icon: LineChart,
    href: ROUTES.MARKET,
    roles: ['farmer', 'buyer', 'admin'],
  },
  {
    title: 'AI Decision Center',
    icon: BrainCircuit,
    href: ROUTES.AI,
    roles: ['farmer', 'admin'],
  },
  {
    title: 'Disease Detection',
    icon: Bug,
    href: ROUTES.DISEASE,
    roles: ['farmer'],
  },
  {
    title: 'Reports & Analytics',
    icon: FileText,
    href: ROUTES.REPORTS,
    roles: ['farmer', 'admin'],
  },
  {
    title: 'My Documents',
    icon: FolderOpen,
    href: ROUTES.DOCUMENTS,
    roles: ['farmer'],
  },
  {
    title: 'Settings',
    icon: Settings,
    href: ROUTES.SETTINGS,
    roles: ['farmer', 'buyer', 'admin'],
  },
];
