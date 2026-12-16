import type {Metadata} from "next";
import Storefront from "@/components/storefront";

const title = "Research Peptides, Purity Reports & Lab Supplies | PURE";
const description = "Compare research peptides and laboratory supplies by size and price. Find supplier sample reports and learn how to check a purity result against a lot number.";

export const metadata: Metadata = {
 title,
 description,
 openGraph: {title, description, siteName:"PURE", type:"website", url:"/"}
};

export default function Page(){
 return <Storefront/>;
}
