package zw.co.ikmsoftwares.billpay;

final class ReminderPolicy {
    static boolean daytime(int hour) { return hour>=9 && hour<19; }
    static boolean emailDue(String due, String today, int count, long last, long now) {
        return due.compareTo(today)<=0 && count<4 && (count==0 || now-last>=7L*86400000);
    }
}
