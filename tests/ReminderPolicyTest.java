package zw.co.ikmsoftwares.billpay;

public class ReminderPolicyTest {
    public static void main(String[] args) {
        String day="2026-01-15";
        long week=604800000L;
        if(ReminderPolicy.daytime(8)||!ReminderPolicy.daytime(9)||ReminderPolicy.daytime(19)
            || ReminderPolicy.emailDue("2026-01-16",day,0,0,week)
            || !ReminderPolicy.emailDue(day,day,0,0,week)
            || ReminderPolicy.emailDue(day,day,1,0,week-1)
            || !ReminderPolicy.emailDue("2026-01-14",day,3,0,week)
            || ReminderPolicy.emailDue(day,day,4,0,week))throw new AssertionError();
        System.out.println("Reminder schedule checks passed");
    }
}
